/**
 * Every class the app ships, in display order.
 *
 * @packageDocumentation
 */
import { createClassRegistry } from '../schema/class-registry.ts';
import { cardClass, controllerClass, deviceClass } from './device-classes.ts';
import { networkSwitchClass, powerClass, safetyCircuitClass } from './equipment-classes.ts';
import { areaClass, networkClass, panelClass, projectClass } from './site-classes.ts';

/** The shipped classes. Adding a class here makes it available everywhere. */
export const CLASSES = createClassRegistry([
  projectClass,
  areaClass,
  panelClass,
  networkClass,
  powerClass,
  safetyCircuitClass,
  networkSwitchClass,
  deviceClass,
  controllerClass,
  cardClass,
]);
