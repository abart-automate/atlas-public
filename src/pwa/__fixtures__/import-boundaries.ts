/**
 * Lint fixture for the pwa layer's boundary rules; never imported by the app.
 * scripts/check-import-boundaries.ts requires lint errors on exactly the `forbidden` lines.
 *
 * @packageDocumentation
 */
import '../../domain/index.ts'; // boundary: forbidden
import '../../persistence/index.ts'; // boundary: forbidden
import '../../io/index.ts'; // boundary: forbidden
import '../../ui/index.ts'; // boundary: forbidden
