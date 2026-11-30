import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  getDocs,
  query,
  where,
  writeBatch,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-workflow-security-test';
const RULES_PATH = 'firestore.rules';

async function runRulesTestSuite() {
  console.log('========================================================================');
  console.log('   Starting Firestore Emulator Security Rules Unit Test Suite          ');
  console.log('========================================================================\n');

  const rulesContent = readFileSync(RULES_PATH, 'utf8');
  console.log(`[INFO] Loaded actual rules from ${RULES_PATH} (${rulesContent.length} bytes)`);

  const host = process.env.FIRESTORE_EMULATOR_HOST?.split(':')[0] || '127.0.0.1';
  const port = parseInt(process.env.FIRESTORE_EMULATOR_HOST?.split(':')[1] || '8088', 10);
  console.log(`[INFO] Connecting to Firestore Emulator at ${host}:${port}`);

  let testEnv: RulesTestEnvironment;
  try {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: rulesContent,
        host,
        port,
      },
    });
  } catch (err: any) {
    console.error('[ERROR] Failed to initialize Firestore test environment with emulator:', err?.message || err);
    throw err;
  }

  let passed = 0;
  let failed = 0;

  async function testCase(name: string, fn: () => Promise<void>) {
    try {
      await fn();
      passed++;
      console.log(`  [PASS] ${name}`);
    } catch (err: any) {
      failed++;
      console.error(`  [FAIL] ${name}`);
      console.error(`         Reason: ${err.message || err}`);
    }
  }

  try {
    // -------------------------------------------------------------------------
    // TEST SECTION 1: Unauthenticated Access (Default Deny)
    // -------------------------------------------------------------------------
    console.log('\n--- 1. Unauthenticated Access Protection ---');

    await testCase('Unauthenticated user cannot read any user profile', async () => {
      const db = testEnv.unauthenticatedContext().firestore();
      await assertFails(getDoc(doc(db, 'users', 'user_alice')));
    });

    await testCase('Unauthenticated user cannot create any task', async () => {
      const db = testEnv.unauthenticatedContext().firestore();
      await assertFails(
        setDoc(doc(db, 'users', 'user_alice', 'tasks', 'task_1'), {
          id: 'task_1',
          userId: 'user_alice',
          title: 'Hacked task',
          dueDate: '2026-11-20',
          status: 'todo',
        })
      );
    });

    await testCase('Unauthenticated user cannot create friend request', async () => {
      const db = testEnv.unauthenticatedContext().firestore();
      await assertFails(
        setDoc(doc(db, 'friend_requests', 'user_alice_user_bob'), {
          id: 'user_alice_user_bob',
          senderId: 'user_alice',
          receiverId: 'user_bob',
          status: 'pending',
          createdAt: new Date().toISOString(),
        })
      );
    });

    // -------------------------------------------------------------------------
    // TEST SECTION 2: User Profiles & PII Isolation
    // -------------------------------------------------------------------------
    console.log('\n--- 2. User Profiles & Privacy (PII Isolation) ---');

    await testCase('User can create their own public profile (without email)', async () => {
      const db = testEnv.authenticatedContext('user_alice').firestore();
      await assertSucceeds(
        setDoc(doc(db, 'users', 'user_alice'), {
          uid: 'user_alice',
          username: 'alice_adventures',
          displayName: 'Alice Wonderland',
          photoURL: 'https://api.dicebear.com/7.x/notionists/svg?seed=alice',
          bio: 'Hello WorkFlow',
          calendarSharingEnabled: true,
          isActive: true,
          createdAt: new Date().toISOString(),
        })
      );
    });

    await testCase('Public profile CANNOT contain email field (Must be rejected)', async () => {
      const db = testEnv.authenticatedContext('user_bob').firestore();
      await assertFails(
        setDoc(doc(db, 'users', 'user_bob'), {
          uid: 'user_bob',
          email: 'bob@secret.com', // FORBIDDEN PII IN PUBLIC PROFILE
          username: 'bob_builder',
          displayName: 'Bob The Builder',
          isActive: true,
          createdAt: new Date().toISOString(),
        })
      );
    });

    await testCase('Public profile CANNOT contain unauthorized ghost fields', async () => {
      const db = testEnv.authenticatedContext('user_bob').firestore();
      await assertFails(
        setDoc(doc(db, 'users', 'user_bob'), {
          uid: 'user_bob',
          isAdmin: true, // GHOST FIELD
          username: 'bob_builder',
          displayName: 'Bob The Builder',
          isActive: true,
          createdAt: new Date().toISOString(),
        })
      );
    });

    await testCase('User can save sensitive PII into private/info subcollection', async () => {
      const db = testEnv.authenticatedContext('user_alice').firestore();
      await assertSucceeds(
        setDoc(doc(db, 'users', 'user_alice', 'private', 'info'), {
          email: 'alice@example.com',
          emailVerified: true,
        })
      );
    });

    await testCase('Other users CANNOT read private/info subcollection', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      await assertFails(getDoc(doc(bobDb, 'users', 'user_alice', 'private', 'info')));
    });

    await testCase('User cannot alter their immutable UID, username, or createdAt', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      await assertFails(
        updateDoc(doc(aliceDb, 'users', 'user_alice'), {
          username: 'alice_hacked',
        })
      );
    });

    // -------------------------------------------------------------------------
    // TEST SECTION 3: Unique Username Registry
    // -------------------------------------------------------------------------
    console.log('\n--- 3. Username Registry & Anti-Spoofing ---');

    await testCase('User can claim a valid, unused username', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      await assertSucceeds(
        setDoc(doc(aliceDb, 'usernames', 'alice_adventures'), {
          uid: 'user_alice',
          username: 'alice_adventures',
        })
      );
    });

    await testCase('Cannot claim an already existing username (Duplicate rejection)', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      await assertFails(
        setDoc(doc(bobDb, 'usernames', 'alice_adventures'), {
          uid: 'user_bob',
          username: 'alice_adventures',
        })
      );
    });

    await testCase('Cannot claim username using spoofed UID', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      await assertFails(
        setDoc(doc(bobDb, 'usernames', 'bobby_tables'), {
          uid: 'user_alice', // SPOOFED UID
          username: 'bobby_tables',
        })
      );
    });

    await testCase('Usernames cannot be updated or deleted', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      await assertFails(deleteDoc(doc(aliceDb, 'usernames', 'alice_adventures')));
    });

    // -------------------------------------------------------------------------
    // TEST SECTION 4: Tasks Privacy & Friend Permissions
    // -------------------------------------------------------------------------
    console.log('\n--- 4. Tasks Privacy & Collaborative Editing ---');

    // Seed tasks for Alice: 1 private, 1 shared view-only, 1 shared collaborative
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const adminDb = context.firestore();
      await setDoc(doc(adminDb, 'users', 'user_alice', 'tasks', 'task_private'), {
        id: 'task_private',
        userId: 'user_alice',
        title: 'Alice Private Budget Audit',
        dueDate: '2026-11-20',
        status: 'todo',
        isSharedWithFriends: false, // PRIVATE
        canFriendsEdit: false,
        createdAt: '2026-11-01T00:00:00Z',
      });
      await setDoc(doc(adminDb, 'users', 'user_alice', 'tasks', 'task_shared_view_only'), {
        id: 'task_shared_view_only',
        userId: 'user_alice',
        title: 'Project Roadmap Overview',
        dueDate: '2026-11-22',
        status: 'in_progress',
        isSharedWithFriends: true, // SHARED
        canFriendsEdit: false,     // VIEW ONLY
        createdAt: '2026-11-01T00:00:00Z',
      });
      await setDoc(doc(adminDb, 'users', 'user_alice', 'tasks', 'task_collaborative'), {
        id: 'task_collaborative',
        userId: 'user_alice',
        title: 'Team Presentation Slides',
        dueDate: '2026-11-25',
        status: 'todo',
        isSharedWithFriends: true, // SHARED
        canFriendsEdit: true,      // COLLABORATIVE
        createdAt: '2026-11-01T00:00:00Z',
      });
      // Establish friendship between Alice and Bob
      await setDoc(doc(adminDb, 'users', 'user_alice', 'friends', 'user_bob'), {
        friendUid: 'user_bob',
        friendUsername: 'bob_builder',
        since: '2026-11-01T00:00:00Z',
      });
      await setDoc(doc(adminDb, 'users', 'user_bob', 'friends', 'user_alice'), {
        friendUid: 'user_alice',
        friendUsername: 'alice_adventures',
        since: '2026-11-01T00:00:00Z',
      });
      await setDoc(doc(adminDb, 'friend_requests', 'user_alice_user_bob'), {
        id: 'user_alice_user_bob',
        senderId: 'user_alice',
        receiverId: 'user_bob',
        status: 'accepted',
        createdAt: '2026-11-01T00:00:00Z',
      });
    });

    await testCase('Alice can read her own private task', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      await assertSucceeds(getDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_private')));
    });

    await testCase('Friend Bob CANNOT read Alice private task (Privacy enforced)', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      await assertFails(getDoc(doc(bobDb, 'users', 'user_alice', 'tasks', 'task_private')));
    });

    await testCase('Friend Bob CAN read Alice shared view-only task', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      await assertSucceeds(getDoc(doc(bobDb, 'users', 'user_alice', 'tasks', 'task_shared_view_only')));
    });

    await testCase('Non-friend Charlie CANNOT read Alice shared task', async () => {
      const charlieDb = testEnv.authenticatedContext('user_charlie').firestore();
      await assertFails(getDoc(doc(charlieDb, 'users', 'user_alice', 'tasks', 'task_shared_view_only')));
    });

    await testCase('Friend Bob CANNOT edit view-only shared task without canFriendsEdit', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      await assertFails(
        updateDoc(doc(bobDb, 'users', 'user_alice', 'tasks', 'task_shared_view_only'), {
          status: 'done',
        })
      );
    });

    await testCase('Friend Bob CAN edit content on collaborative task with canFriendsEdit', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      await assertSucceeds(
        updateDoc(doc(bobDb, 'users', 'user_alice', 'tasks', 'task_collaborative'), {
          status: 'done',
          description: 'Bob updated the slide deck',
        })
      );
    });

    await testCase('Friend Bob CANNOT modify ownership or permission fields on collaborative task', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      await assertFails(
        updateDoc(doc(bobDb, 'users', 'user_alice', 'tasks', 'task_collaborative'), {
          userId: 'user_bob', // STEAL OWNERSHIP
        })
      );
      await assertFails(
        updateDoc(doc(bobDb, 'users', 'user_alice', 'tasks', 'task_collaborative'), {
          canFriendsEdit: false, // ALTER PERMISSION
        })
      );
    });

    await testCase('Friend Bob CANNOT delete Alice task (Delete is owner only)', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      await assertFails(deleteDoc(doc(bobDb, 'users', 'user_alice', 'tasks', 'task_collaborative')));
    });

    // -------------------------------------------------------------------------
    // TEST SECTION 5: Friend Requests & Anti-Tampering
    // -------------------------------------------------------------------------
    console.log('\n--- 5. Friend Requests Workflow ---');

    await testCase('User can send friend request to another user', async () => {
      const charlieDb = testEnv.authenticatedContext('user_charlie').firestore();
      await assertSucceeds(
        setDoc(doc(charlieDb, 'friend_requests', 'user_charlie_user_alice'), {
          id: 'user_charlie_user_alice',
          senderId: 'user_charlie',
          receiverId: 'user_alice',
          status: 'pending',
          createdAt: new Date().toISOString(),
        })
      );
    });

    await testCase('Sender CANNOT accept their own friend request', async () => {
      const charlieDb = testEnv.authenticatedContext('user_charlie').firestore();
      await assertFails(
        updateDoc(doc(charlieDb, 'friend_requests', 'user_charlie_user_alice'), {
          status: 'accepted',
        })
      );
    });

    await testCase('Recipient Alice CAN accept pending friend request', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      await assertSucceeds(
        updateDoc(doc(aliceDb, 'friend_requests', 'user_charlie_user_alice'), {
          status: 'accepted',
          updatedAt: new Date().toISOString(),
        })
      );
    });

    // -------------------------------------------------------------------------
    // TEST SECTION 6: Unfriend & Immediate Access Revocation
    // -------------------------------------------------------------------------
    console.log('\n--- 6. Unfriend & Instant Access Revocation ---');

    await testCase('Batch unfriend deletes reciprocal records & request', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      const batch = writeBatch(aliceDb);
      batch.delete(doc(aliceDb, 'users', 'user_alice', 'friends', 'user_bob'));
      batch.delete(doc(aliceDb, 'users', 'user_bob', 'friends', 'user_alice'));
      batch.delete(doc(aliceDb, 'friend_requests', 'user_alice_user_bob'));
      await assertSucceeds(batch.commit());
    });

    await testCase('Ex-friend Bob immediately loses access to Alice shared tasks', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      await assertFails(getDoc(doc(bobDb, 'users', 'user_alice', 'tasks', 'task_collaborative')));
    });

    await testCase('Ex-friend Bob cannot forge friendship record without active request', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      await assertFails(
        setDoc(doc(bobDb, 'users', 'user_alice', 'friends', 'user_bob'), {
          friendUid: 'user_bob',
          friendUsername: 'bob_builder',
          since: new Date().toISOString(),
        })
      );
    });

    // -------------------------------------------------------------------------
    // TEST SECTION 7: Data Validation & Negative Constraints
    // -------------------------------------------------------------------------
    console.log('\n--- 7. Data Validation & Boundary Constraints ---');

    await testCase('Reject task with invalid status', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_bad_status'), {
          id: 'task_bad_status',
          userId: 'user_alice',
          title: 'Invalid status task',
          dueDate: '2026-11-20',
          status: 'completed_forever', // INVALID STATUS
          createdAt: new Date().toISOString(),
        })
      );
    });

    await testCase('Reject task with title exceeding 300 characters', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_overflow'), {
          id: 'task_overflow',
          userId: 'user_alice',
          title: 'A'.repeat(301), // EXCEEDS 300
          dueDate: '2026-11-20',
          status: 'todo',
          createdAt: new Date().toISOString(),
        })
      );
    });

  } finally {
    await testEnv.cleanup();
    console.log('\n[INFO] Cleaned up test environment');
  }

  console.log('\n========================================================================');
  console.log(`   Final Emulator Test Result: ${passed} Passed, ${failed} Failed`);
  console.log('========================================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

runRulesTestSuite().catch((err) => {
  console.error('[FATAL] Rules test execution error:', err);
  process.exit(1);
});
