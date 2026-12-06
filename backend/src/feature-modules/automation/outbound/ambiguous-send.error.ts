/**
 * Thrown by a MessageSender when it cannot tell whether the message was delivered (timeout after
 * the request was sent, connection reset). The job is marked "unknown" and never retried, so the
 * user cannot receive a duplicate.
 */
export class AmbiguousSendError extends Error {
  constructor(message = 'Send outcome is unknown') {
    super(message);
    this.name = 'AmbiguousSendError';
  }
}
