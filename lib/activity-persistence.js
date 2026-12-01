export function activityPersistenceError(cause) {
  const error = new Error('activity_persistence_incomplete');
  error.status = 503;
  error.detail = { retryable: true };
  error.cause = cause;
  return error;
}

export async function requireActivityPersistence(write) {
  try {
    const result = await write();
    if (result?.ok === false) throw new Error(result.reason || 'activity_summary_not_saved');
    return result;
  } catch (cause) {
    if (cause?.message === 'activity_persistence_incomplete' && cause?.status === 503) throw cause;
    throw activityPersistenceError(cause);
  }
}
