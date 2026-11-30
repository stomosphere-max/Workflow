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
import assert from 'node:assert/strict';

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

    await testCase('Owner can update private/info with valid emailVerified boolean', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      await assertSucceeds(
        updateDoc(doc(aliceDb, 'users', 'user_alice', 'private', 'info'), {
          emailVerified: false,
        })
      );
    });

    await testCase('Owner CANNOT write invalid field types or ghost fields to private/info', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      await assertFails(
        updateDoc(doc(aliceDb, 'users', 'user_alice', 'private', 'info'), {
          email: 12345 as any,
        })
      );
      await assertFails(
        updateDoc(doc(aliceDb, 'users', 'user_alice', 'private', 'info'), {
          emailVerified: 'true' as any,
        })
      );
      await assertFails(
        updateDoc(doc(aliceDb, 'users', 'user_alice', 'private', 'info'), {
          isAdmin: true,
        })
      );
    });

    await testCase('Owner CANNOT write to arbitrary docId under private subcollection', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'private', 'other_doc'), {
          email: 'alice@example.com',
        })
      );
    });

    await testCase('Owner CANNOT delete private/info document', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      await assertFails(deleteDoc(doc(aliceDb, 'users', 'user_alice', 'private', 'info')));
    });

    await testCase('Other users CANNOT read or write private/info subcollection', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      await assertFails(getDoc(doc(bobDb, 'users', 'user_alice', 'private', 'info')));
      await assertFails(
        setDoc(doc(bobDb, 'users', 'user_alice', 'private', 'info'), {
          email: 'hacked@example.com',
        })
      );
    });

    await testCase('User cannot alter their immutable username on profile', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      await assertFails(
        updateDoc(doc(aliceDb, 'users', 'user_alice'), {
          username: 'alice_hacked',
        })
      );
    });

    await testCase('User cannot alter their immutable UID on profile', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      await assertFails(
        updateDoc(doc(aliceDb, 'users', 'user_alice'), {
          uid: 'user_bob',
        })
      );
    });

    await testCase('User cannot alter their immutable createdAt on profile', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      await assertFails(
        updateDoc(doc(aliceDb, 'users', 'user_alice'), {
          createdAt: '2020-01-01T00:00:00Z',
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
      // Seed a task with sharing disabled even though canFriendsEdit is true (defense-in-depth)
      await setDoc(doc(adminDb, 'users', 'user_alice', 'tasks', 'task_private_flag_combo'), {
        id: 'task_private_flag_combo',
        userId: 'user_alice',
        title: 'Private Even If Edit Flag True',
        dueDate: '2026-11-26',
        status: 'todo',
        isSharedWithFriends: false,
        canFriendsEdit: true,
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

    await testCase('Owner CANNOT change task userId or createdAt', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      await assertFails(
        updateDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_private'), {
          userId: 'user_bob',
        })
      );
      await assertFails(
        updateDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_private'), {
          createdAt: '2020-01-01T00:00:00Z',
        })
      );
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

    await testCase('Owner CAN list all own tasks (private + shared)', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      const snap = await assertSucceeds(getDocs(collection(aliceDb, 'users', 'user_alice', 'tasks')));
      assert.equal(snap.size, 4);
    });

    await testCase('Friend Bob CAN query/list shared tasks with where(isSharedWithFriends == true)', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      const q = query(
        collection(bobDb, 'users', 'user_alice', 'tasks'),
        where('isSharedWithFriends', '==', true)
      );
      const snap = await assertSucceeds(getDocs(q));
      assert.equal(snap.size, 2);
      const ids = snap.docs.map((d) => d.id);
      assert.equal(ids.includes('task_private'), false);
    });

    await testCase('Friend Bob CANNOT run unfiltered list query on Alice tasks', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      await assertFails(getDocs(collection(bobDb, 'users', 'user_alice', 'tasks')));
    });

    await testCase('Non-friend Charlie CANNOT list Alice shared tasks even with filter', async () => {
      const charlieDb = testEnv.authenticatedContext('user_charlie').firestore();
      const q = query(
        collection(charlieDb, 'users', 'user_alice', 'tasks'),
        where('isSharedWithFriends', '==', true)
      );
      await assertFails(getDocs(q));
    });

    await testCase('Friend Bob CANNOT edit task when sharing is disabled (even if canFriendsEdit is true)', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      await assertFails(getDoc(doc(bobDb, 'users', 'user_alice', 'tasks', 'task_private_flag_combo')));
      await assertFails(
        updateDoc(doc(bobDb, 'users', 'user_alice', 'tasks', 'task_private_flag_combo'), {
          status: 'done',
        })
      );
    });

    await testCase('Friend Bob CANNOT edit view-only shared task when canFriendsEdit is false', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      await assertFails(
        updateDoc(doc(bobDb, 'users', 'user_alice', 'tasks', 'task_shared_view_only'), {
          status: 'done',
        })
      );
    });

    await testCase('Friend Bob CAN edit content and valid subtasks on collaborative task', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      await assertSucceeds(
        updateDoc(doc(bobDb, 'users', 'user_alice', 'tasks', 'task_collaborative'), {
          status: 'done',
          description: 'Bob updated the slide deck',
          subtasks: [
            { id: 'st-1', title: 'Draft outline', completed: true },
            { id: 'st-2', title: 'Review charts', completed: false },
          ],
        })
      );
    });

    await testCase('Friend Bob CANNOT modify isSharedWithFriends on collaborative task', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      await assertFails(
        updateDoc(doc(bobDb, 'users', 'user_alice', 'tasks', 'task_collaborative'), {
          isSharedWithFriends: false,
        })
      );
    });

    await testCase('Friend Bob CANNOT modify canFriendsEdit on collaborative task', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      await assertFails(
        updateDoc(doc(bobDb, 'users', 'user_alice', 'tasks', 'task_collaborative'), {
          canFriendsEdit: false,
        })
      );
    });

    await testCase('Friend Bob CANNOT modify userId or createdAt on collaborative task', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      await assertFails(
        updateDoc(doc(bobDb, 'users', 'user_alice', 'tasks', 'task_collaborative'), {
          userId: 'user_bob',
        })
      );
      await assertFails(
        updateDoc(doc(bobDb, 'users', 'user_alice', 'tasks', 'task_collaborative'), {
          createdAt: '2020-01-01T00:00:00Z',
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

      await testEnv.withSecurityRulesDisabled(async (context) => {
        const adminDb = context.firestore();
        const aliceFriendSnap = await getDoc(doc(adminDb, 'users', 'user_alice', 'friends', 'user_bob'));
        const bobFriendSnap = await getDoc(doc(adminDb, 'users', 'user_bob', 'friends', 'user_alice'));
        const reqSnap = await getDoc(doc(adminDb, 'friend_requests', 'user_alice_user_bob'));
        assert.equal(aliceFriendSnap.exists(), false);
        assert.equal(bobFriendSnap.exists(), false);
        assert.equal(reqSnap.exists(), false);
      });
    });

    await testCase('Ex-friend Bob immediately loses get & list access to Alice shared tasks', async () => {
      const bobDb = testEnv.authenticatedContext('user_bob').firestore();
      await assertFails(getDoc(doc(bobDb, 'users', 'user_alice', 'tasks', 'task_collaborative')));
      await assertFails(
        getDocs(
          query(
            collection(bobDb, 'users', 'user_alice', 'tasks'),
            where('isSharedWithFriends', '==', true)
          )
        )
      );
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
    // TEST SECTION 7: Data Validation & Boundary Constraints
    // -------------------------------------------------------------------------
    console.log('\n--- 7. Data Validation & Boundary Constraints ---');

    await testCase('Owner can create task with valid estimatedHours, actualHours, reminderMinutesBefore, and subtasks', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      await assertSucceeds(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_full_valid'), {
          id: 'task_full_valid',
          userId: 'user_alice',
          title: 'Quarterly Financial Review',
          dueDate: '2026-12-01',
          status: 'in_progress',
          estimatedHours: 2.5,
          actualHours: 1,
          reminderMinutesBefore: 30,
          isImportantMeeting: true,
          isSharedWithFriends: false,
          canFriendsEdit: false,
          subtasks: [
            { id: 'st-1', title: 'Collect sheets', completed: true },
            { id: 'st-2', title: 'Prepare deck', completed: false },
          ],
          createdAt: new Date().toISOString(),
        })
      );
    });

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

    await testCase('Reject invalid estimatedHours and actualHours (negative, out of range, or wrong type)', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      const base = {
        userId: 'user_alice',
        title: 'Hours validation test',
        dueDate: '2026-11-20',
        status: 'todo',
        createdAt: new Date().toISOString(),
      };
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_neg_est'), {
          ...base,
          id: 'task_neg_est',
          estimatedHours: -1,
        })
      );
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_str_est'), {
          ...base,
          id: 'task_str_est',
          estimatedHours: '2 hours',
        })
      );
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_huge_act'), {
          ...base,
          id: 'task_huge_act',
          actualHours: 1001,
        })
      );
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_bool_act'), {
          ...base,
          id: 'task_bool_act',
          actualHours: true,
        })
      );
    });

    await testCase('Reject invalid reminderMinutesBefore (non-int, negative, out of range, or string)', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      const base = {
        userId: 'user_alice',
        title: 'Reminder validation test',
        dueDate: '2026-11-20',
        status: 'todo',
        createdAt: new Date().toISOString(),
      };
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_float_rem'), {
          ...base,
          id: 'task_float_rem',
          reminderMinutesBefore: 15.5,
        })
      );
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_neg_rem'), {
          ...base,
          id: 'task_neg_rem',
          reminderMinutesBefore: -5,
        })
      );
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_str_rem'), {
          ...base,
          id: 'task_str_rem',
          reminderMinutesBefore: '30',
        })
      );
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_huge_rem'), {
          ...base,
          id: 'task_huge_rem',
          reminderMinutesBefore: 50000,
        })
      );
    });

    await testCase('Reject malformed subtasks structures and oversized subtasks array', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      const base = {
        userId: 'user_alice',
        title: 'Subtasks validation test',
        dueDate: '2026-11-20',
        status: 'todo',
        createdAt: new Date().toISOString(),
      };
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_st_str'), {
          ...base,
          id: 'task_st_str',
          subtasks: ['Step 1'],
        })
      );
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_st_missing'), {
          ...base,
          id: 'task_st_missing',
          subtasks: [
            { id: 'st-1', title: 'Valid first', completed: true },
            { id: 'st-2', title: 'Missing completed' },
          ],
        })
      );
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_st_bad_type'), {
          ...base,
          id: 'task_st_bad_type',
          subtasks: [{ id: 'st-1', title: 'Bad completed', completed: 'yes' }],
        })
      );
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_st_ghost'), {
          ...base,
          id: 'task_st_ghost',
          subtasks: [{ id: 'st-1', title: 'Ghost field', completed: false, extra: true }],
        })
      );
      const eightValid = Array.from({ length: 8 }, (_, i) => ({
        id: `st-${i}`,
        title: `Step ${i}`,
        completed: i % 2 === 0,
      }));
      await assertSucceeds(
        updateDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_full_valid'), {
          subtasks: eightValid,
        })
      );
      const nineOverflow = Array.from({ length: 9 }, (_, i) => ({
        id: `st-${i}`,
        title: `Step ${i}`,
        completed: false,
      }));
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_st_overflow'), {
          ...base,
          id: 'task_st_overflow',
          subtasks: nineOverflow,
        })
      );
    });

    await testCase('Reject invalid task field types (title, dueDate, booleans, subtasks non-list)', async () => {
      const aliceDb = testEnv.authenticatedContext('user_alice').firestore();
      const base = {
        userId: 'user_alice',
        title: 'Type check task',
        dueDate: '2026-11-20',
        status: 'todo',
        createdAt: new Date().toISOString(),
      };
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_bad_title_type'), {
          ...base,
          id: 'task_bad_title_type',
          title: 12345,
        })
      );
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_bad_duedate_type'), {
          ...base,
          id: 'task_bad_duedate_type',
          dueDate: 20261120,
        })
      );
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_bad_shared_type'), {
          ...base,
          id: 'task_bad_shared_type',
          isSharedWithFriends: 'true',
        })
      );
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_bad_edit_type'), {
          ...base,
          id: 'task_bad_edit_type',
          canFriendsEdit: 1,
        })
      );
      await assertFails(
        setDoc(doc(aliceDb, 'users', 'user_alice', 'tasks', 'task_bad_subtasks_type'), {
          ...base,
          id: 'task_bad_subtasks_type',
          subtasks: 'not-a-list',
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
