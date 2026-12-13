/**
 * One record's card in a class list (DECISIONS › List cards): its thumbnail, or its class's icon
 * on a tile of the class's colour; its name, Area and Panel, the records it links to (a Device's
 * Networks) and its description; its counts of related records; and its completion as a bar, with
 * a second bar for the records inside it where its class's card asks for one (a Panel). What each
 * class shows is data in the domain (`listCard`), so nothing here names a class.
 *
 * @packageDocumentation
 */
import { IonCard, IonIcon } from '@ionic/react';
import type { CSSProperties } from 'react';
import {
  CLASSES,
  completionPercent,
  listCard,
  NAVIGATION,
  type Completion,
} from '../../domain/index.ts';
import type { CardFacts } from '../../persistence/card-facts.ts';
import type { SummaryRow } from '../../persistence/database.ts';
import { NAVIGATION_ICON_IMAGES } from '../navigation.ts';
import { useThumbnail } from './use-thumbnail.ts';

/** What a blank name shows. */
const UNNAMED = 'Unnamed';

const named = (name: string) => (name === '' ? UNNAMED : name);

/** The card's place line: "Area / Panel", or whichever of them it has. */
export function cardLocation(facts: CardFacts | undefined): string | undefined {
  const parts = [facts?.areaName, facts?.panelName].flatMap((name) =>
    name === undefined ? [] : [named(name)],
  );
  return parts.length === 0 ? undefined : parts.join(' / ');
}

/** The Ionic colour of a completion %: red under half, amber until done, green when done. */
export function completionTone(percent: number): 'danger' | 'warning' | 'success' {
  return percent >= 100 ? 'success' : percent >= 50 ? 'warning' : 'danger';
}

/** A class's icon, its plural name for counts and its colour. */
function classLook(classId: string) {
  const entry = NAVIGATION.find((e) => e.classId === classId);
  return {
    icon: entry === undefined ? undefined : NAVIGATION_ICON_IMAGES[entry.icon],
    plural: entry?.label ?? CLASSES.get(classId)?.label ?? classId,
    colour: listCard(classId).colour,
  };
}

const muted: CSSProperties = {
  margin: '2px 0 0',
  fontSize: '0.85em',
  color: 'var(--ion-color-medium)',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
};

/** One completion bar, with an optional label before it and its % after. */
function CompletionBar({ label, completion }: { label?: string; completion: Completion }) {
  const empty = completion.total === 0 && label !== undefined;
  const percent = completionPercent(completion);
  const colour = `var(--ion-color-${completionTone(percent)})`;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.8em' }}>
      {label !== undefined && (
        <span style={{ width: '5.5em', color: 'var(--ion-color-medium)' }}>{label}</span>
      )}
      <div
        style={{
          flex: 1,
          height: 6,
          borderRadius: 3,
          background: 'var(--ion-color-step-150, rgba(127, 127, 127, 0.2))',
          overflow: 'hidden',
        }}
      >
        {!empty && (
          <div style={{ width: `${String(percent)}%`, height: '100%', background: colour }} />
        )}
      </div>
      <span style={{ minWidth: '2.8em', textAlign: 'right', color: empty ? undefined : colour }}>
        {empty ? '—' : `${String(percent)}%`}
      </span>
    </div>
  );
}

/** Props of {@link ListCardItem}. */
export interface ListCardItemProps {
  readonly summary: SummaryRow;
  /** Its card facts; absent until read. */
  readonly facts?: CardFacts;
  /** Where tapping it goes. */
  readonly link: string;
}

/**
 * A record's list card. Cards off screen skip layout and paint (`content-visibility`), so a list
 * of 1,000 still scrolls smoothly (Phase 3 bar).
 */
export function ListCardItem({ summary, facts, link }: ListCardItemProps) {
  const thumbnail = useThumbnail(summary.thumbKey);
  const own = classLook(summary.classId);
  const card = listCard(summary.classId);
  const location = cardLocation(facts);
  const linked = facts?.linked ?? [];
  const counts = card.counts.map((classId) => ({
    classId,
    n: facts?.counts[classId] ?? 0,
    ...classLook(classId),
  }));
  return (
    <IonCard
      routerLink={link}
      style={{
        contentVisibility: 'auto',
        containIntrinsicSize: 'auto 120px',
        margin: '8px 16px',
      }}
    >
      <div style={{ display: 'flex', gap: 12, padding: '12px 12px 8px' }}>
        <div
          style={{
            width: 56,
            height: 56,
            flex: 'none',
            borderRadius: 8,
            overflow: 'hidden',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: own.colour,
            background: `color-mix(in srgb, ${own.colour} 16%, transparent)`,
          }}
        >
          {thumbnail !== undefined ? (
            <img
              src={thumbnail}
              alt=""
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          ) : (
            own.icon !== undefined && (
              <IonIcon icon={own.icon} aria-hidden="true" style={{ fontSize: 26 }} />
            )
          )}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2
            style={{
              margin: 0,
              fontSize: '1.05em',
              fontWeight: 600,
              color: 'var(--ion-text-color)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {named(summary.name)}
          </h2>
          {location !== undefined && <p style={muted}>{location}</p>}
          {linked.length > 0 && <p style={muted}>{linked.map(named).join(', ')}</p>}
          {summary.description !== undefined && (
            <p
              style={{
                ...muted,
                // Two lines at most.
                whiteSpace: 'normal',
                lineHeight: 1.3,
                maxHeight: '2.6em',
              }}
            >
              {summary.description}
            </p>
          )}
          {counts.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', marginTop: 6 }}>
              {counts.map((count) => (
                <span
                  key={count.classId}
                  role="img"
                  aria-label={`${String(count.n)} ${count.plural}`}
                  title={count.plural}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 3,
                    fontSize: '0.85em',
                    color: count.colour,
                  }}
                >
                  {count.icon !== undefined && <IonIcon icon={count.icon} aria-hidden="true" />}
                  <span aria-hidden="true">{count.n}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
      <div style={{ padding: '0 12px 10px', display: 'grid', gap: 4 }}>
        {facts?.contents === undefined ? (
          <CompletionBar completion={summary.completion} />
        ) : (
          <>
            <CompletionBar
              label={CLASSES.get(summary.classId)?.label ?? summary.classId}
              completion={summary.completion}
            />
            <CompletionBar label="Contents" completion={facts.contents} />
          </>
        )}
      </div>
    </IonCard>
  );
}
