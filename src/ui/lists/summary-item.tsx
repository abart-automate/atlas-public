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
}

/** A list row for one record. A record with no name shows "Unnamed". */
export function SummaryItem({ summary, link }: SummaryItemProps) {
  const thumbnail = useThumbnail(summary.thumbKey);
  return (
    <IonItem routerLink={link} detail>
      <IonThumbnail slot="start">
        {thumbnail !== undefined && <img src={thumbnail} alt="" />}
      </IonThumbnail>
      <IonLabel>{summary.name === '' ? 'Unnamed' : summary.name}</IonLabel>
      <IonNote slot="end">{`${String(completionPercent(summary.completion))}%`}</IonNote>
    </IonItem>
  );
}
