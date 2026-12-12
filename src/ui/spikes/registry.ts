import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

/** A device spike reachable at `#/spike/<name>`. */
export interface SpikeDefinition {
  /** Route name; also the name of its write-up. */
  name: string;
  title: string;
  /** What it measures, shown in the spike list. */
  summary: string;
  /** Loaded only when opened, so spikes add nothing to the normal app's start-up. */
  Page: LazyExoticComponent<ComponentType>;
}

/** All spikes, in task order. */
export const SPIKES: readonly SpikeDefinition[] = [
  {
    name: 'camera-resolution',
    title: 'Camera resolution',
    summary: 'Phone camera (file input) vs in-app camera: pixels, file size, time per shot.',
    Page: lazy(() => import('./camera-resolution.tsx')),
  },
  {
    name: 'multi-capture',
    title: 'Multi-capture',
    summary: 'Shots per minute: "Take another" loop vs continuous in-app capture, saved at once.',
    Page: lazy(() => import('./multi-capture.tsx')),
  },
  {
    name: 'media-import',
    title: 'Media import',
    summary: 'Pick many photos and videos from Photos and Files; check names and originals.',
    Page: lazy(() => import('./media-import.tsx')),
  },
  {
    name: 'video-audio',
    title: 'Video and audio',
    summary: 'Clip formats, MB per minute and cross-platform playback; checks the clip limits.',
    Page: lazy(() => import('./video-audio.tsx')),
  },
  {
    name: 'storage-quota',
    title: 'Storage quota',
    summary: 'Writes up to 3 GB in 100 MB steps; quota estimate vs actual, and data survival.',
    Page: lazy(() => import('./storage-quota.tsx')),
  },
  {
    name: 'large-export',
    title: 'Large export',
    summary: 'Streams up to 2 GB into ZIP parts and shares each; time, memory and part size.',
    Page: lazy(() => import('./large-export.tsx')),
  },
  {
    name: 'user-name-autofill',
    title: 'User name autofill',
    summary: 'Does the keyboard offer the contact-card name for autocomplete="name"?',
    Page: lazy(() => import('./user-name-autofill.tsx')),
  },
  {
    name: 'persistence',
    title: 'Persistence (Phase 2 check)',
    summary:
      'Create, edit, undo and delete on real IndexedDB; relaunch offline; check it survived.',
    Page: lazy(() => import('./persistence-check-page.tsx')),
  },
  {
    name: 'media',
    title: 'Media (Phase 3 check)',
    summary:
      'Import photos, video and audio through the real pipeline; originals kept byte for byte.',
    Page: lazy(() => import('./media-check-page.tsx')),
  },
  {
    name: 'video-quality',
    title: 'Video quality (Phase 3 D4)',
    summary: 'Record video in the app at a chosen size and bit rate, or import a Camera app clip.',
    Page: lazy(() => import('./video-quality.tsx')),
  },
  {
    name: 'export',
    title: 'Export and import (Phase 4 check)',
    summary: 'Full-size project to ZIP parts and back: dry run, records and every file checked.',
    Page: lazy(() => import('./export-check-page.tsx')),
  },
];
