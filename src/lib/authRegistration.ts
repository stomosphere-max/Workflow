import { User } from 'firebase/auth';
import { doc, Firestore, getDoc, runTransaction } from 'firebase/firestore';
import { UserProfile } from '../types';

export class UsernameTakenError extends Error {
  readonly username: string;

  constructor(username: string) {
    super(`ชื่อผู้ใช้ @${username} มีผู้อื่นใช้งานแล้ว กรุณาเลือกชื่ออื่น`);
    this.name = 'UsernameTakenError';
    this.username = username;
  }
}

export class ProfileAlreadyExistsError extends Error {
  constructor() {
    super('โปรไฟล์ของบัญชีนี้ถูกสร้างไว้แล้ว');
    this.name = 'ProfileAlreadyExistsError';
  }
}

export interface ValidatedRegistrationInput {
  cleanEmail: string;
  cleanUsername: string;
  safeDisplayName: string;
}

export function validateRegistrationInput(
  email: string,
  rawUsername: string,
  displayName: string
): ValidatedRegistrationInput {
  const cleanEmail = email.trim();
  const cleanUsername = rawUsername.trim().toLowerCase();
  const cleanDisplayName = displayName.trim();

  const usernameRegex = /^[a-zA-Z0-9_]{3,20}$/;
  if (!usernameRegex.test(cleanUsername)) {
    throw new Error(
      'ชื่อผู้ใช้ (Username) ต้องมีความยาว 3-20 ตัวอักษร ประกอบด้วย a-z, 0-9 และ _ เท่านั้น'
    );
  }

  if (!cleanDisplayName) {
    throw new Error('กรุณากรอกชื่อที่แสดง (Display Name)');
  }

  if (!cleanEmail || cleanEmail.length > 200) {
    throw new Error('อีเมลไม่ถูกต้องหรือมีความยาวเกิน 200 ตัวอักษร');
  }

  return {
    cleanEmail,
    cleanUsername,
    safeDisplayName: cleanDisplayName.slice(0, 100),
  };
}

export interface ReserveProfileParams {
  db: Firestore;
  uid: string;
  email: string;
  username: string;
  displayName: string;
  photoURL: string;
  bio?: string;
}

export async function reserveUsernameAndCreateProfile({
  db,
  uid,
  email,
  username,
  displayName,
  photoURL,
  bio = 'สมาชิกใหม่แห่ง WorkFlow Social',
}: ReserveProfileParams): Promise<Omit<UserProfile, 'email'>> {
  const userDocRef = doc(db, 'users', uid);
  const privateDocRef = doc(db, 'users', uid, 'private', 'info');
  const usernameDocRef = doc(db, 'usernames', username);

  try {
    return await runTransaction(db, async (transaction) => {
      const usernameSnap = await transaction.get(usernameDocRef);
      if (usernameSnap.exists()) {
        throw new UsernameTakenError(username);
      }

      const userSnap = await transaction.get(userDocRef);
      if (userSnap.exists()) {
        throw new ProfileAlreadyExistsError();
      }

      const now = new Date().toISOString();
      const publicProfile: Omit<UserProfile, 'email'> = {
        uid,
        username,
        displayName,
        photoURL,
        bio,
        calendarSharingEnabled: true,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };

      transaction.set(userDocRef, publicProfile);
      transaction.set(privateDocRef, {
        email,
        emailVerified: false,
      });
      transaction.set(usernameDocRef, {
        uid,
        username,
      });

      return publicProfile;
    });
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    if (code === 'permission-denied') {
      try {
        const latestUsernameSnap = await getDoc(usernameDocRef);
        if (latestUsernameSnap.exists()) {
          throw new UsernameTakenError(username);
        }
      } catch (checkErr) {
        if (checkErr instanceof UsernameTakenError) {
          throw checkErr;
        }
      }
    }
    throw err;
  }
}

export interface EmailRegistrationDeps<TUser extends Pick<User, 'uid' | 'email' | 'emailVerified'> = User> {
  isRegisteringRef: { current: boolean };
  createAuthUser: (email: string, pass: string) => Promise<{ user: TUser }>;
  reserveProfile: (params: {
    uid: string;
    email: string;
    username: string;
    displayName: string;
    photoURL: string;
  }) => Promise<Omit<UserProfile, 'email'>>;
  deleteAuthUser: (user: TUser) => Promise<void>;
  signOutAuth: () => Promise<void>;
  updateAuthProfile: (
    user: TUser,
    profile: { displayName: string; photoURL: string }
  ) => Promise<void>;
  sendVerificationEmail: (user: TUser) => Promise<void>;
  onSuccess: (user: TUser, profile: UserProfile) => void;
  onRollback: () => void;
}

export async function executeEmailRegistrationFlow<
  TUser extends Pick<User, 'uid' | 'email' | 'emailVerified'> = User,
>(
  email: string,
  pass: string,
  rawUsername: string,
  displayName: string,
  deps: EmailRegistrationDeps<TUser>
): Promise<UserProfile> {
  if (deps.isRegisteringRef.current) {
    throw new Error('กำลังดำเนินการสมัครสมาชิก กรุณารอสักครู่');
  }

  const { cleanEmail, cleanUsername, safeDisplayName } = validateRegistrationInput(
    email,
    rawUsername,
    displayName
  );

  deps.isRegisteringRef.current = true;
  try {
    // 1. Create Firebase Auth user first so subsequent Firestore reads/writes are authenticated
    const cred = await deps.createAuthUser(cleanEmail, pass);
    const user = cred.user;
    const defaultAvatar = `https://api.dicebear.com/7.x/notionists/svg?seed=${cleanUsername}`;

    // 2. Atomically check username uniqueness and create profile + private info + username registry
    let publicProfile: Omit<UserProfile, 'email'>;
    try {
      publicProfile = await deps.reserveProfile({
        uid: user.uid,
        email: cleanEmail,
        username: cleanUsername,
        displayName: safeDisplayName,
        photoURL: defaultAvatar,
      });
    } catch (firestoreErr: unknown) {
      let rollbackSucceeded = false;
      try {
        await deps.deleteAuthUser(user);
        rollbackSucceeded = true;
      } catch (rollbackErr) {
        console.error('Failed to rollback Firebase Auth user after Firestore failure:', rollbackErr);
        try {
          await deps.signOutAuth();
        } catch {
          // Ignore secondary signOut failure
        }
      }

      deps.onRollback();

      if (firestoreErr instanceof UsernameTakenError) {
        if (rollbackSucceeded) {
          throw new Error(firestoreErr.message);
        }
        throw new Error(
          `ชื่อผู้ใช้ @${cleanUsername} มีผู้อื่นใช้งานแล้ว แต่ไม่สามารถยกเลิกบัญชีชั่วคราวได้ กรุณาเข้าสู่ระบบด้วยอีเมลที่สมัครไว้เพื่อตั้งค่าโปรไฟล์อัตโนมัติ หรือลองใหม่อีกครั้ง`
        );
      }

      if (firestoreErr instanceof ProfileAlreadyExistsError) {
        throw new Error('โปรไฟล์ของบัญชีนี้มีอยู่ในระบบแล้ว กรุณาเข้าสู่ระบบแทน');
      }

      console.error('Email registration Firestore write error:', firestoreErr);
      const errCode =
        typeof firestoreErr === 'object' && firestoreErr !== null && 'code' in firestoreErr
          ? String((firestoreErr as { code?: unknown }).code || '')
          : '';

      if (!rollbackSucceeded) {
        throw new Error(
          'ไม่สามารถบันทึกข้อมูลโปรไฟล์ลงระบบได้ และไม่สามารถยกเลิกบัญชีชั่วคราวอัตโนมัติได้ กรุณาเข้าสู่ระบบด้วยอีเมลที่สมัครไว้เพื่อกู้คืนโปรไฟล์'
        );
      }

      if (errCode === 'permission-denied') {
        throw new Error(
          'ไม่สามารถบันทึกข้อมูลโปรไฟล์ได้ เนื่องจากสิทธิ์การเข้าถึงฐานข้อมูลไม่เพียงพอ ระบบได้ยกเลิกการสร้างบัญชีชั่วคราวให้แล้ว กรุณาลองใหม่หรือติดต่อผู้ดูแลระบบ'
        );
      }

      throw new Error(
        'ไม่สามารถบันทึกข้อมูลโปรไฟล์ลงระบบได้ในขณะนี้ ระบบได้ยกเลิกการสร้างบัญชีชั่วคราวให้แล้ว กรุณาลองใหม่อีกครั้ง'
      );
    }

    // 3. Best-effort Auth profile update & verification email (account & Firestore profile already committed)
    try {
      await deps.updateAuthProfile(user, {
        displayName: safeDisplayName,
        photoURL: defaultAvatar,
      });
    } catch (profileErr) {
      console.warn('Update Auth profile notice:', profileErr);
    }

    try {
      await deps.sendVerificationEmail(user);
    } catch (verifyErr) {
      console.warn('Send email verification notice:', verifyErr);
    }

    const fullProfile: UserProfile = {
      ...publicProfile,
      email: cleanEmail,
    };

    deps.onSuccess(user, fullProfile);
    return fullProfile;
  } finally {
    deps.isRegisteringRef.current = false;
  }
}
