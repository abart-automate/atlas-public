/**
 * One record in a list, from its summary: thumbnail, name and completion (DECISIONS › Lists).
 *
 * @packageDocumentation
 */
import { IonItem, IonLabel, IonNote, IonThumbnail } from '@ionic/react';
import { completionPercent } from '../../domain/index.ts';
import type { SummaryRow } from '../../persistence/database.ts';
import { useThumbnail } from './use-thumbnail.ts';

/** Props of {@link SummaryItem}. */
export interface SummaryItemProps {
  readonly summary: SummaryRow;
  /** Where tapping it goes. */
  readonly link: string;
  /** A second line under the name, such as the Panel it sits in. */
  readonly note?: string;
}

/**
 * A list row for one record. A record with no name shows "Unnamed". Rows off screen skip layout
 * and paint (`content-visibility`), so a list of 1,000 still scrolls smoothly (Phase 3 bar).
 */
export function SummaryItem({ summary, link, note }: SummaryItemProps) {
  const thumbnail = useThumbnail(summary.thumbKey);
  const name = summary.name === '' ? 'Unnamed' : summary.name;
  return (
    <IonItem
      routerLink={link}
      detail
      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 64px' }}
    >
      <IonThumbnail slot="start">
        {thumbnail !== undefined && <img src={thumbnail} alt="" />}
      </IonThumbnail>
      {note === undefined ? (
        <IonLabel>{name}</IonLabel>
      ) : (
        <IonLabel>
          <h2>{name}</h2>
          <p>{note}</p>
        </IonLabel>
      )}
      <IonNote slot="end">{`${String(completionPercent(summary.completion))}%`}</IonNote>
    </IonItem>
  );
}
