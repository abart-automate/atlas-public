/**
 * Lint fixture for the ui layer's boundary rules; never imported by the app.
 * scripts/check-import-boundaries.ts requires lint errors on exactly the `forbidden` lines
 * (none here: the ui layer may import every other layer).
 *
 * @packageDocumentation
 */
import '../../domain/index.ts'; // boundary: allowed
import '../../persistence/index.ts'; // boundary: allowed
import '../../io/index.ts'; // boundary: allowed
import '../../pwa/index.ts'; // boundary: allowed
import 'react'; // boundary: allowed
