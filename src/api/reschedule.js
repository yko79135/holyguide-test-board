import { authenticate, sql, send, fail, body } from './_lib.js';
import { createHandler } from './_reschedule-core.mjs';

export default createHandler({ authenticate, sql, send, fail, body });
