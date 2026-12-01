// Admin SDK create preconditions may arrive as gRPC statuses or as an HTTP
// error thrown by the REST auth transport before google-gax normalizes it.
function restStatus(value) {
  let body = value;
  if (typeof body === 'string') {
    if (body.length > 32768) return '';
    try { body = JSON.parse(body); } catch { return ''; }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return '';
  return typeof body.error?.status === 'string' ? body.error.status
    : typeof body.status === 'string' ? body.status : '';
}

export function isFirestoreAlreadyExistsError(error) {
  if ([6, '6', 'already-exists', 'ALREADY_EXISTS'].includes(error?.code)) return true;
  const httpConflict = [error?.code, error?.status, error?.response?.status]
    .some(value => value === 409 || value === '409');
  if (!httpConflict) return false;
  // HTTP409 also represents ABORTED and other conflicts. Only the explicit
  // canonical status acknowledges an immutable create as already persisted.
  const status = restStatus(error?.response?.data) || restStatus(error?.details)
    || (typeof error?.status === 'string' && error.status !== '409' ? error.status : '')
    || restStatus(error?.message);
  return status === 'ALREADY_EXISTS';
}
