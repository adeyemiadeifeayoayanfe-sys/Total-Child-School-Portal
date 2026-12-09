export function canRevokeBroadsheetApproval(role: string, status: string) {
  return role === 'super_admin' && status === 'approved';
}

export function canEditRevokedBroadsheet(role: string, status: string | null | undefined, revokedAt: string | null | undefined) {
  return (role === 'admin' || role === 'super_admin') && status === 'submitted' && Boolean(revokedAt);
}

export function buildApprovalRevocationUpdate(actorId: string, reason: string, revokedAt: string) {
  return {
    status: 'submitted' as const,
    approved_at: null,
    approved_by: null,
    approval_revoked_at: revokedAt,
    approval_revoked_by: actorId,
    approval_revocation_reason: reason,
  };
}
