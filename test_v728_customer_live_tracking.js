const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

// 1. ZERO Google paid API calls or API keys on Customer Map
const trackSrc = read('src/components/RealTimeRiderMap.tsx');
const secretPattern = new RegExp('AIza' + 'Sy');
assert.ok(!trackSrc.includes('dumri-google-route'), 'Customer map must NOT call dumri-google-route');
assert.ok(!trackSrc.includes('routes.googleapis.com'), 'Customer map must NOT call Google Routes API');
assert.ok(!secretPattern.test(trackSrc), 'Customer map must NOT contain any Google API key');
console.log('PASS [1/6]: Customer map uses zero paid Google Maps API quota');

// 2. RLS-safe direct rider_locations query by order_id (no longer blocked by rider_profiles RLS)
assert.ok(trackSrc.includes(".from('rider_locations')"), 'Customer map must query rider_locations directly');
assert.ok(trackSrc.includes(".eq('order_id', validOrderId)"), 'Customer map must filter rider_locations by order_id');
assert.ok(!trackSrc.includes('FleetService.getOnlineRiders'), 'Customer map must NOT call RLS-blocked FleetService.getOnlineRiders');
console.log('PASS [2/6]: RLS-safe rider_locations order_id fallback query verified');

// 3. Rider Live GPS Broadcaster: request_pos handshake, 5s heartbeat, multi-order & throttled DB checkpoints
const gpsSrc = read('src/utils/riderNavigationGps.ts');
assert.ok(gpsSrc.includes("event: 'request_pos'"), 'Rider GPS hook must respond to customer request_pos handshake');
assert.ok(gpsSrc.includes('STATIONARY_HEARTBEAT_MS = 5000'), 'Rider GPS hook must send 5s stationary heartbeat');
assert.ok(gpsSrc.includes("from('rider_locations').insert"), 'Rider GPS hook must persist throttled order-scoped checkpoints');
assert.ok(gpsSrc.includes('order_id: oid'), 'DB checkpoints must include order_id so customer RLS allows SELECT');
assert.ok(gpsSrc.includes('computeBearingDeg'), 'Rider GPS hook must compute movement bearing fallback');

const activeJobSrc = read('app/(rider)/active-job.tsx');
assert.ok(activeJobSrc.includes('enabled: activeOrders.length > 0,'), 'Active job GPS must stay active even in queue view');
assert.ok(activeJobSrc.includes('orderIds: activeOrderIds'), 'Active job GPS must pass all active orderIds');
console.log('PASS [3/6]: Rider GPS request_pos handshake, heartbeat, multi-order & DB checkpoints verified');

// 4. Customer Map Accuracy: request_pos, MAP_READY, no fake rider before assignment, <=40m guard, Valhalla+OSRM, snap & trim, deadband
assert.ok(trackSrc.includes("event: 'request_pos'"), 'Customer map must emit request_pos on subscribe');
assert.ok(trackSrc.includes("msg.type === 'MAP_READY'"), 'Customer map must handle MAP_READY');
assert.ok(trackSrc.includes('opacity: hasRiderAssigned ? 1 : 0'), 'Customer map must hide fake rider marker before assignment');
assert.ok(trackSrc.includes('ARRIVAL_GUARD_M = 40'), 'Customer map must enforce <= 40m arrival guard');
assert.ok(trackSrc.includes('valhalla1.openstreetmap.de/route'), 'Customer map must use free Valhalla motorcycle routing');
assert.ok(trackSrc.includes('router.project-osrm.org/route/v1/driving/'), 'Customer map must retain OSRM fallback');
assert.ok(trackSrc.includes('projectOntoCustomerRoute') && trackSrc.includes('trimPassedCustomerTrail'), 'Customer map must road-snap & trim passed yellow trail');
assert.ok(trackSrc.includes('CUSTOMER_DRIFT_DEADBAND_M = 4'), 'Customer map must enforce stationary drift deadband');
console.log('PASS [4/6]: Customer map road-snapping, trail trimming, <=40m guard & deadband verified');

// 5. FleetService order-scoped updateRiderLocation
const fleetSrc = read('src/services/fleetService.ts');
assert.ok(fleetSrc.includes('orderId?: number | null') && fleetSrc.includes('order_id: validOrderId'), 'FleetService.updateRiderLocation must accept and persist optional order_id');
console.log('PASS [5/6]: FleetService.updateRiderLocation supports order_id');

// 6. DB index & daily 3-day prune migration
const migSrc = read('supabase/migrations/20261221080000_prune_rider_locations_3d.sql');
assert.ok(migSrc.includes('idx_rider_locations_order_recorded'), 'Migration must create order_id + recorded_at index');
assert.ok(migSrc.includes('dumri-prune-rider-locations-daily'), 'Migration must schedule 3-day cleanup cron');
console.log('PASS [6/6]: DB index & 3-day prune migration verified');

console.log('V728_CUSTOMER_TRACKING_PASSED (6/6)');
