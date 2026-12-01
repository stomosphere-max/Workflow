import {
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import {
  collection,
  doc,
  Firestore,
  getDoc,
  getDocs,
  query,
  where,
  writeBatch,
} from 'firebase/firestore';
import assert from 'node:assert/strict';
import {
  executeEmailRegistrationFlow,
  reserveUsernameAndCreateProfile,
} from '../src/lib/authRegistration';
import { UserProfile } from '../src/types';

const PROJECT_ID = 'demo-workflow-security-test';
const RULES_PATH = 'firestore.rules';

interface SimAuthUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  displayName: string | null;
  photoURL: string | null;
}

class InMemoryAuthSimulator {
  private usersByEmail = new Map<string, SimAuthUser>();
  private usersByUid = new Map<string, SimAuthUser>();
  public currentUser: SimAuthUser | null = null;
  private listeners: Array<(user: SimAuthUser | null) => Promise<void> | void> = [];

  onAuthStateChanged(cb: (user: SimAuthUser | null) => Promise<void> | void) {
    this.listeners.push(cb);
  }

  private async emit(user: SimAuthUser | null) {
    for (const cb of this.listeners) {
      await cb(user);
    }
  }

  async createUserWithEmailAndPassword(email: string, _pass: string): Promise<{ user: SimAuthUser }> {
    const cleanEmail = email.trim().toLowerCase();
    if (this.usersByEmail.has(cleanEmail)) {
      const err: Error & { code?: string } = new Error('Firebase: Error (auth/email-already-in-use).');
      err.code = 'auth/email-already-in-use';
      throw err;
    }
    const uid = `uid_${cleanEmail.replace(/[^a-z0-9]/g, '_')}_${Math.random().toString(36).slice(2, 6)}`;
    const user: SimAuthUser = {
      uid,
      email: cleanEmail,
      emailVerified: false,
      displayName: null,
      photoURL: null,
    };
    this.usersByEmail.set(cleanEmail, user);
    this.usersByUid.set(uid, user);
    this.currentUser = user;
    // Trigger onAuthStateChanged concurrently just like real Firebase Auth SDK does!
    await this.emit(user);
    return { user };
  }

  async signInWithGoogle(uid: string, email: string, displayName: string): Promise<SimAuthUser> {
    let user = this.usersByUid.get(uid);
    if (!user) {
      user = {
        uid,
        email,
        emailVerified: true,
        displayName,
        photoURL: `https://example.com/${uid}.png`,
      };
      this.usersByEmail.set(email.toLowerCase(), user);
      this.usersByUid.set(uid, user);
    }
    this.currentUser = user;
    await this.emit(user);
    return user;
  }

  async deleteUser(user: SimAuthUser): Promise<void> {
    if (user.email) {
      this.usersByEmail.delete(user.email.toLowerCase());
    }
    this.usersByUid.delete(user.uid);
    if (this.currentUser?.uid === user.uid) {
      this.currentUser = null;
      await this.emit(null);
    }
  }

  async signOut(): Promise<void> {
    this.currentUser = null;
    await this.emit(null);
  }

  hasUserByEmail(email: string): boolean {
    return this.usersByEmail.has(email.trim().toLowerCase());
  }

  hasUserByUid(uid: string): boolean {
    return this.usersByUid.has(uid);
  }
}

async function runRegisterFlowTests() {
  console.log('========================================================================');
  console.log('   Starting Email Registration & Auth Flow Integration Test Suite       ');
  console.log('========================================================================\n');

  const rulesContent = readFileSync(RULES_PATH, 'utf8');
  const host = process.env.FIRESTORE_EMULATOR_HOST?.split(':')[0] || '127.0.0.1';
  const port = parseInt(process.env.FIRESTORE_EMULATOR_HOST?.split(':')[1] || '8088', 10);

  const testEnv: RulesTestEnvironment = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: rulesContent, host, port },
  });

  let passed = 0;
  let failed = 0;

  async function testCase(name: string, fn: () => Promise<void>) {
    await testEnv.clearFirestore();
    try {
      await fn();
      passed++;
      console.log(`  [PASS] ${name}`);
    } catch (err: any) {
      failed++;
      console.error(`  [FAIL] ${name}`);
      console.error(`         Reason: ${err?.stack || err?.message || err}`);
    }
  }

  // Helper replicating AuthContext's onAuthStateChanged handler
  function attachAuthContextSync(
    authSim: InMemoryAuthSimulator,
    isEmailRegisteringRef: { current: boolean },
    state: {
      currentUser: SimAuthUser | null;
      userProfile: UserProfile | null;
      autoProvisionCalls: number;
    }
  ) {
    authSim.onAuthStateChanged(async (user) => {
      if (user && isEmailRegisteringRef.current) {
        return;
      }
      state.currentUser = user;
      if (!user) {
        state.userProfile = null;
        return;
      }

      const db = testEnv.authenticatedContext(user.uid, {
        email: user.email || '',
        email_verified: user.emailVerified,
      }).firestore() as unknown as Firestore;

      const userDocRef = doc(db, 'users', user.uid);
      const snapshot = await getDoc(userDocRef);
      if (snapshot.exists()) {
        state.userProfile = {
          ...(snapshot.data() as UserProfile),
          email: user.email || '',
        };
      } else {
        state.autoProvisionCalls++;
        const rawBase = (user.email?.split('@')[0] || `user_${user.uid.slice(0, 5)}`)
          .toLowerCase()
          .replace(/[^a-zA-Z0-9_]/g, '_');
        const safeBase = (rawBase.length >= 3 ? rawBase : `user_${rawBase}`).slice(0, 14);
        const chosenUsername = `${safeBase}_${Math.floor(100 + Math.random() * 900)}`;

        const now = new Date().toISOString();
        const publicProfile = {
          uid: user.uid,
          username: chosenUsername,
          displayName: (user.displayName || 'สมาชิก WorkFlow').slice(0, 100),
          photoURL: user.photoURL || `https://api.dicebear.com/7.x/notionists/svg?seed=${user.uid}`,
          bio: 'ยินดีที่ได้รู้จัก! กำลังวางแผนงานด้วย WorkFlow',
          calendarSharingEnabled: true,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        };

        const batch = writeBatch(db);
        batch.set(userDocRef, publicProfile);
        batch.set(doc(db, 'users', user.uid, 'private', 'info'), {
          email: user.email || '',
          emailVerified: user.emailVerified || false,
        });
        batch.set(doc(db, 'usernames', chosenUsername), {
          uid: user.uid,
          username: chosenUsername,
        });
        await batch.commit();

        state.userProfile = {
          ...publicProfile,
          email: user.email || '',
        };
      }
    });
  }

  function createDeps(
    authSim: InMemoryAuthSimulator,
    isEmailRegisteringRef: { current: boolean },
    state: { currentUser: SimAuthUser | null; userProfile: UserProfile | null }
  ) {
    return {
      isRegisteringRef: isEmailRegisteringRef,
      createAuthUser: (cleanEmail: string, pass: string) =>
        authSim.createUserWithEmailAndPassword(cleanEmail, pass),
      reserveProfile: ({ uid, email, username, displayName, photoURL }: {
        uid: string;
        email: string;
        username: string;
        displayName: string;
        photoURL: string;
      }) => {
        const db = testEnv.authenticatedContext(uid, { email }).firestore() as unknown as Firestore;
        return reserveUsernameAndCreateProfile({
          db,
          uid,
          email,
          username,
          displayName,
          photoURL,
        });
      },
      deleteAuthUser: (user: SimAuthUser) => authSim.deleteUser(user),
      signOutAuth: () => authSim.signOut(),
      updateAuthProfile: async (
        user: SimAuthUser,
        profile: { displayName: string; photoURL: string }
      ) => {
        user.displayName = profile.displayName;
        user.photoURL = profile.photoURL;
      },
      sendVerificationEmail: async () => {},
      onSuccess: (user: SimAuthUser, profile: UserProfile) => {
        state.currentUser = user;
        state.userProfile = profile;
      },
      onRollback: () => {
        state.currentUser = null;
        state.userProfile = null;
      },
    };
  }

  try {
    await testCase('1 & 4 & 5 & 6. Register with new username creates 1 profile + 1 username registry without onAuthStateChanged race', async () => {
      const authSim = new InMemoryAuthSimulator();
      const isEmailRegisteringRef = { current: false };
      const state = { currentUser: null as SimAuthUser | null, userProfile: null as UserProfile | null, autoProvisionCalls: 0 };
      attachAuthContextSync(authSim, isEmailRegisteringRef, state);

      const profile = await executeEmailRegistrationFlow(
        'alice@example.com',
        'Secret123!',
        'Alice_Dev',
        'Alice Developer',
        createDeps(authSim, isEmailRegisteringRef, state)
      );

      assert.equal(isEmailRegisteringRef.current, false, 'isRegisteringRef must reset in finally');
      assert.equal(state.autoProvisionCalls, 0, 'onAuthStateChanged must NOT auto-provision during email registration');
      assert.equal(profile.username, 'alice_dev');
      assert.equal(state.userProfile?.username, 'alice_dev');
      assert.ok(state.currentUser, 'currentUser must be set');

      const db = testEnv.authenticatedContext(profile.uid, { email: 'alice@example.com' }).firestore();
      const allUsers = await getDocs(collection(db, 'users'));
      const allUsernames = await getDocs(collection(db, 'usernames'));
      assert.equal(allUsers.size, 1, 'Exactly 1 public user profile must be created');
      assert.equal(allUsernames.size, 1, 'Exactly 1 username registry record must be created');

      const usernameDoc = await getDoc(doc(db, 'usernames', 'alice_dev'));
      assert.equal(usernameDoc.exists(), true);
      assert.equal(usernameDoc.data()?.uid, profile.uid);

      const privateDoc = await getDoc(doc(db, 'users', profile.uid, 'private', 'info'));
      assert.equal(privateDoc.exists(), true);
      assert.equal(privateDoc.data()?.email, 'alice@example.com');
    });

    await testCase('2. Register with duplicate username fails cleanly and rolls back Auth user', async () => {
      const authSim = new InMemoryAuthSimulator();
      const isEmailRegisteringRef = { current: false };
      const state = { currentUser: null as SimAuthUser | null, userProfile: null as UserProfile | null, autoProvisionCalls: 0 };
      attachAuthContextSync(authSim, isEmailRegisteringRef, state);

      const first = await executeEmailRegistrationFlow(
        'first@example.com',
        'Secret123!',
        'shared_name',
        'First User',
        createDeps(authSim, isEmailRegisteringRef, state)
      );

      await assert.rejects(
        () =>
          executeEmailRegistrationFlow(
            'second@example.com',
            'Secret123!',
            'Shared_Name',
            'Second User',
            createDeps(authSim, isEmailRegisteringRef, state)
          ),
        (err: Error) => err.message.includes('@shared_name') && err.message.includes('มีผู้อื่นใช้งานแล้ว')
      );

      assert.equal(isEmailRegisteringRef.current, false, 'Flag must reset after duplicate username error');
      assert.equal(authSim.hasUserByEmail('second@example.com'), false, 'Second Auth user MUST be rolled back');
      assert.equal(state.currentUser, null, 'Rollback must clear currentUser');
      assert.equal(state.userProfile, null, 'Rollback must clear userProfile');

      // Ensure first user's username registry and profile remain untouched
      const db = testEnv.authenticatedContext(first.uid).firestore();
      const unameSnap = await getDoc(doc(db, 'usernames', 'shared_name'));
      assert.equal(unameSnap.data()?.uid, first.uid);
    });

    await testCase('3. Register with duplicate email fails with auth/email-already-in-use', async () => {
      const authSim = new InMemoryAuthSimulator();
      const isEmailRegisteringRef = { current: false };
      const state = { currentUser: null as SimAuthUser | null, userProfile: null as UserProfile | null, autoProvisionCalls: 0 };
      attachAuthContextSync(authSim, isEmailRegisteringRef, state);

      await executeEmailRegistrationFlow(
        'dup@example.com',
        'Secret123!',
        'user_one',
        'User One',
        createDeps(authSim, isEmailRegisteringRef, state)
      );

      await assert.rejects(
        () =>
          executeEmailRegistrationFlow(
            'dup@example.com',
            'Secret123!',
            'user_two',
            'User Two',
            createDeps(authSim, isEmailRegisteringRef, state)
          ),
        (err: Error & { code?: string }) => err.code === 'auth/email-already-in-use'
      );

      assert.equal(isEmailRegisteringRef.current, false);
    });

    await testCase('7. Google Sign-in new user triggers auto-provisioning normally', async () => {
      const authSim = new InMemoryAuthSimulator();
      const isEmailRegisteringRef = { current: false };
      const state = { currentUser: null as SimAuthUser | null, userProfile: null as UserProfile | null, autoProvisionCalls: 0 };
      attachAuthContextSync(authSim, isEmailRegisteringRef, state);

      const user = await authSim.signInWithGoogle('google_new_1', 'g.new@gmail.com', 'Google New');
      assert.equal(state.autoProvisionCalls, 1);
      assert.equal(state.userProfile?.uid, user.uid);
      assert.ok(state.userProfile?.username.startsWith('g_new_'));

      const db = testEnv.authenticatedContext(user.uid).firestore();
      const profSnap = await getDoc(doc(db, 'users', user.uid));
      assert.equal(profSnap.exists(), true);
      const unameSnap = await getDoc(doc(db, 'usernames', state.userProfile!.username));
      assert.equal(unameSnap.data()?.uid, user.uid);
    });

    await testCase('8. Google Sign-in existing user does NOT create duplicate profile or username', async () => {
      const authSim = new InMemoryAuthSimulator();
      const isEmailRegisteringRef = { current: false };
      const state = { currentUser: null as SimAuthUser | null, userProfile: null as UserProfile | null, autoProvisionCalls: 0 };
      attachAuthContextSync(authSim, isEmailRegisteringRef, state);

      const user = await authSim.signInWithGoogle('google_existing_1', 'g.exist@gmail.com', 'Google Existing');
      const originalUsername = state.userProfile!.username;
      assert.equal(state.autoProvisionCalls, 1);

      await authSim.signOut();
      await authSim.signInWithGoogle('google_existing_1', 'g.exist@gmail.com', 'Google Existing');

      assert.equal(state.autoProvisionCalls, 1, 'Existing Google user must NOT re-run auto-provisioning');
      assert.equal(state.userProfile?.username, originalUsername);

      const db = testEnv.authenticatedContext(user.uid).firestore();
      const usernameMatches = await getDocs(query(collection(db, 'usernames'), where('uid', '==', user.uid)));
      assert.equal(usernameMatches.size, 1, 'Existing Google user must keep exactly 1 username record');
    });

    await testCase('9a. Firestore write failure rolls back Auth user so no orphaned Auth user remains', async () => {
      const authSim = new InMemoryAuthSimulator();
      const isEmailRegisteringRef = { current: false };
      const state = { currentUser: null as SimAuthUser | null, userProfile: null as UserProfile | null, autoProvisionCalls: 0 };
      attachAuthContextSync(authSim, isEmailRegisteringRef, state);

      const deps = createDeps(authSim, isEmailRegisteringRef, state);
      deps.reserveProfile = async () => {
        const err: Error & { code?: string } = new Error('7 PERMISSION_DENIED: Missing or insufficient permissions.');
        err.code = 'permission-denied';
        throw err;
      };

      await assert.rejects(
        () => executeEmailRegistrationFlow('fail@example.com', 'Secret123!', 'fail_user', 'Fail User', deps),
        (err: Error) =>
          err.message.includes('สิทธิ์การเข้าถึงฐานข้อมูลไม่เพียงพอ') &&
          !err.message.includes('PERMISSION_DENIED')
      );

      assert.equal(authSim.hasUserByEmail('fail@example.com'), false, 'Orphaned Auth user must be deleted');
      assert.equal(isEmailRegisteringRef.current, false);
    });

    await testCase('9b. When Firestore fails AND deleteAuthUser rollback fails, signs out and throws recovery message', async () => {
      const authSim = new InMemoryAuthSimulator();
      const isEmailRegisteringRef = { current: false };
      const state = { currentUser: null as SimAuthUser | null, userProfile: null as UserProfile | null, autoProvisionCalls: 0 };
      attachAuthContextSync(authSim, isEmailRegisteringRef, state);

      const deps = createDeps(authSim, isEmailRegisteringRef, state);
      deps.reserveProfile = async () => {
        throw new Error('network error');
      };
      deps.deleteAuthUser = async () => {
        throw new Error('cannot delete user offline');
      };

      await assert.rejects(
        () => executeEmailRegistrationFlow('stuck@example.com', 'Secret123!', 'stuck_user', 'Stuck User', deps),
        (err: Error) => err.message.includes('กรุณาเข้าสู่ระบบด้วยอีเมลที่สมัครไว้เพื่อกู้คืนโปรไฟล์')
      );

      assert.equal(authSim.currentUser, null, 'Fallback signOut should clear active session');
      assert.equal(isEmailRegisteringRef.current, false);
    });

    await testCase('10. Concurrent registrations for the same username allow only 1 winner', async () => {
      const authSim = new InMemoryAuthSimulator();
      const refA = { current: false };
      const refB = { current: false };
      const stateA = { currentUser: null as SimAuthUser | null, userProfile: null as UserProfile | null };
      const stateB = { currentUser: null as SimAuthUser | null, userProfile: null as UserProfile | null };

      const results = await Promise.allSettled([
        executeEmailRegistrationFlow(
          'race_a@example.com',
          'Secret123!',
          'race_handle',
          'Race A',
          createDeps(authSim, refA, stateA)
        ),
        executeEmailRegistrationFlow(
          'race_b@example.com',
          'Secret123!',
          'race_handle',
          'Race B',
          createDeps(authSim, refB, stateB)
        ),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      assert.equal(fulfilled.length, 1, 'Exactly one concurrent registration may claim the username');
      assert.equal(rejected.length, 1, 'The losing concurrent registration must fail and rollback');
      assert.ok(
        String((rejected[0].reason as Error)?.message || '').includes('@race_handle'),
        'Losing concurrent registration must report duplicate username error'
      );
      const aExists = authSim.hasUserByEmail('race_a@example.com');
      const bExists = authSim.hasUserByEmail('race_b@example.com');
      assert.equal(Number(aExists) + Number(bExists), 1, 'Only winning Auth user should remain');
    });
  } finally {
    await testEnv.cleanup();
  }

  console.log('\n========================================================================');
  console.log(`   Register Flow Emulator Test Result: ${passed} Passed, ${failed} Failed`);
  console.log('========================================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

runRegisterFlowTests().catch((err) => {
  console.error('[FATAL] Register flow test execution error:', err);
  process.exit(1);
});
