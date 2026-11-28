import { realtimeSessionHandler } from '../../lib/realtime.js';

/** POST /api/advisor/realtime-session: voice of the in-game booking advisor (Clara) */
export default realtimeSessionHandler('advisor');
