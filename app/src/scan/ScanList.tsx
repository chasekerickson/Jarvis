// The list of your saved scans, each with its photo, what it is, and when it was taken.

import {Button, TextColor, TextStyle, TextView, VerticalList} from '@wearables-ui-toolkit/mrbd';
import {cubeOutline} from '@wearables-ui-toolkit/icons';
import type {ScanInfo} from './scanStore';

export interface ListedScan extends ScanInfo {
  thumb?: string;
}

function when(time: number): string {
  return new Date(time).toLocaleString([], {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'});
}

export function ScanList({scans, onOpen}: {scans: ListedScan[] | null; onOpen: (scan: ScanInfo) => void}) {
  return (
    <VerticalList className="scan-list" aria-label="Your scans">
      {scans === null ? (
        <TextView as="p" textStyle={TextStyle.BODY2} textColor={TextColor.SECONDARY}>
          Looking for your scans…
        </TextView>
      ) : scans.length === 0 ? (
        <TextView as="p" textStyle={TextStyle.BODY2}>
          No scans yet. Pinch New scan, or say “Jarvis, scan this”.
        </TextView>
      ) : (
        scans.map((s) => (
          <Button
            key={s.id}
            title={s.object ? s.object.name.replace(/^(a|an|the) /i, '') : when(s.createdAt)}
            subtitle={s.object ? when(s.createdAt) : s.service}
            avatarSrc={s.thumb}
            alwaysShowText
            avatarAlt="Photo of the scanned object"
            icon={s.thumb ? undefined : cubeOutline}
            onClick={() => onOpen(s)}
          />
        ))
      )}
    </VerticalList>
  );
}
