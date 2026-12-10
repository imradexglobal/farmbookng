type ErrorWithCode = { code?: unknown; message?: unknown };

const AUTH_MESSAGES: Record<string, string> = {
  'auth/invalid-credential': 'The email or password is incorrect. Check your details and try again.',
  'auth/wrong-password': 'The email or password is incorrect. Check your details and try again.',
  'auth/user-not-found': 'We could not find an account with those sign-in details. Check them or ask an administrator for an invitation.',
  'auth/invalid-email': 'Enter a valid email address.',
  'auth/email-already-in-use': 'That email is already linked to an account. Try signing in or use a different email.',
  'auth/weak-password': 'Choose a stronger password with at least 6 characters.',
  'auth/too-many-requests': 'There have been too many attempts. Wait a few minutes, then try again.',
  'auth/user-disabled': 'This login has been disabled. Ask an administrator to review the account.',
  'auth/operation-not-allowed': 'This sign-in method is not enabled for Farm Book. Ask an administrator to review the sign-in setup.',
  'auth/invalid-action-code': 'That email link is invalid or has expired. Request a new link and try again.',
  'auth/requires-recent-login': 'For your security, sign out and sign back in before trying this change again.',
  'auth/invalid-verification-code': 'That verification link is invalid or has expired. Request a new one and try again.',
  'auth/expired-action-code': 'That verification link has expired. Request a new one and try again.',
  'auth/network-request-failed': 'Farm Book could not reach the sign-in service. Check your internet connection and try again.',
};

function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const code = (error as ErrorWithCode).code;
  if (typeof code === 'string') return code.toLowerCase();
  const message = (error as ErrorWithCode).message;
  if (typeof message !== 'string') return undefined;
  const match = message.toLowerCase().match(/auth\/[a-z-]+|permission-denied|missing or insufficient permissions|unauthenticated|unavailable|deadline-exceeded|resource-exhausted|failed-precondition|not-found|invalid-argument/);
  if (!match) return undefined;
  return match[0] === 'missing or insufficient permissions' ? 'permission-denied' : match[0];
}

/** Convert backend failures to actionable messages without exposing SDK or database details. */
export function userFriendlyError(error: unknown, action = 'complete this action'): string {
  const code = errorCode(error);
  if (code && AUTH_MESSAGES[code]) return AUTH_MESSAGES[code];

  if (code === 'permission-denied' || code === 'firestore/permission-denied') {
    return `You do not have access to ${action}. Ask an Owner or Admin to check your role and pen assignments. If you were just granted access, refresh Farm Book and try again.`;
  }
  if (code === 'unauthenticated' || code === 'firestore/unauthenticated') {
    return `Your sign-in session expired before Farm Book could ${action}. Sign in again, then retry.`;
  }
  if (code === 'unavailable' || code === 'deadline-exceeded' || code === 'network-error') {
    return `Farm Book could not connect while trying to ${action}. Check your internet connection and try again.`;
  }
  if (code === 'resource-exhausted') {
    return `Farm Book is receiving too many requests right now. Wait a moment, then try to ${action} again.`;
  }
  if (code === 'already-exists' || code === 'auth/credential-already-in-use') {
    return 'A record with these details already exists. Refresh the page and check for a matching record.';
  }
  if (code === 'failed-precondition') {
    return `Farm Book could not ${action} because a required step is incomplete. Refresh the page; if this continues, ask an administrator for help.`;
  }
  if (code === 'not-found') {
    return `Farm Book could not find the record needed to ${action}. Refresh the page; the record may have been removed or changed by another user.`;
  }
  if (code === 'aborted' || code === 'cancelled') {
    return `Farm Book could not ${action} because the record changed at the same time. Refresh the page and try again.`;
  }
  if (code === 'invalid-argument' || code === 'out-of-range') {
    return 'Some of the information is incomplete or invalid. Review the highlighted fields and try again.';
  }

  // App-generated validation and workflow errors are already written for users.
  if (error instanceof Error && error.message && !/FirebaseError|Firebase: Error \(/i.test(error.message)) {
    return error.message;
  }

  if (error) console.warn(`[Farm Book] Could not ${action}:`, error);
  return `Farm Book could not ${action}. Please try again. If the problem continues, ask an administrator for help.`;
}
