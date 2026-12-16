// The buttons along the bottom of the scan screen, for each stage of a scan.

import type {RefObject} from 'react';
import {Button, ButtonRail, IsolatedControl, type ButtonHandle} from '@wearables-ui-toolkit/mrbd';
import {
  arrowClockwiseOutline,
  arrowDownloadOutline,
  arrowLeftOutline,
  bookmarkStackFilled,
  cameraBadgeAIFilled,
  cubeFilled,
  cubeOutline,
  gestureIndexThumbTapRHFilled,
  gestureIndexThumbTapRHOutline,
  grid9PerspectiveOutline,
  microphoneFilled,
  microphoneSlashFilled,
  plusOutline,
  wandFilled,
} from '@wearables-ui-toolkit/icons';
import type {HologramMode} from './hologram';

export type Phase = 'aiming' | 'building' | 'viewer' | 'list' | 'problem';
export type ScanKind = 'object' | 'room';

export interface DockRefs {
  toggle: RefObject<ButtonHandle | null>;
  newScan: RefObject<ButtonHandle | null>;
  back: RefObject<ButtonHandle | null>;
  mic: RefObject<ButtonHandle | null>;
  scan: RefObject<ButtonHandle | null>;
  build: RefObject<ButtonHandle | null>;
}

interface Props {
  phase: Phase;
  refs: DockRefs;
  mode: HologramMode;
  kind: ScanKind;
  /** Room pictures taken so far, and the most allowed. */
  shots: number;
  maxShots: number;
  aimReady: boolean;
  mic: {on: boolean; thinking: boolean; toggle: () => void};
  hand: {on: boolean; starting: boolean; toggle: () => void};
  onSpin: (radians: number) => void;
  onMode: (mode: HologramMode) => void;
  onSave: () => void;
  /** Adds another picture to the scan on screen. */
  onAdd: () => void;
  onShoot: () => void;
  onBuild: () => void;
  onKind: (kind: ScanKind) => void;
  onNewScan: () => void;
  onList: () => void;
  onClose: () => void;
}

export function ScanDock(p: Props) {
  const {phase, refs} = p;
  const viewer = phase === 'viewer';
  const aiming = phase === 'aiming';
  const room = p.kind === 'room';
  return (
    <>
      {viewer ? (
        <IsolatedControl
          icon={arrowClockwiseOutline}
          minimumValue={0}
          maximumValue={360}
          defaultValue={0}
          incrementPercentage={1 / 24}
          onValueChanged={(deg) => p.onSpin((deg * Math.PI) / 180)}
          aria-label="Spin the model: press left or right"
        />
      ) : null}
      <ButtonRail>
        {viewer ? (
          <Button
            ref={refs.toggle}
            title={p.mode === 'wire' ? 'Colour' : 'Hologram'}
            icon={p.mode === 'wire' ? cubeFilled : cubeOutline}
            onClick={() => p.onMode(p.mode === 'wire' ? 'color' : 'wire')}
            aria-label={p.mode === 'wire' ? 'Show in full colour' : 'Show as blue hologram'}
          />
        ) : null}
        {viewer ? (
          <Button
            ref={refs.mic}
            title={p.mic.on ? 'Mute' : 'Talk'}
            icon={p.mic.on ? microphoneFilled : microphoneSlashFilled}
            showLoader={p.mic.thinking}
            onClick={p.mic.toggle}
            aria-label={p.mic.on ? 'Stop Jarvis listening' : 'Give Jarvis voice commands'}
          />
        ) : null}
        {viewer ? (
          <Button
            title={p.hand.on ? 'Hand on' : 'Hand'}
            icon={p.hand.on ? gestureIndexThumbTapRHFilled : gestureIndexThumbTapRHOutline}
            showLoader={p.hand.starting}
            onClick={p.hand.toggle}
            aria-label={p.hand.on ? 'Stop hand control' : 'Control Jarvis with your hand (uses the camera)'}
          />
        ) : null}
        {viewer ? (
          <Button title="Save" icon={arrowDownloadOutline} onClick={p.onSave} aria-label="Save the 3D file (.glb)" />
        ) : null}
        {viewer ? (
          <Button title="Add" icon={plusOutline} onClick={p.onAdd} aria-label="Add another picture to this scan" />
        ) : null}
        {aiming ? (
          <Button
            ref={refs.scan}
            title="Scan"
            icon={cameraBadgeAIFilled}
            showLoader={!p.aimReady}
            onClick={p.onShoot}
            aria-label={room ? `Take picture ${Math.min(p.shots + 1, p.maxShots)} of up to ${p.maxShots}` : 'Take the scan now'}
          />
        ) : null}
        {aiming && room && p.shots > 0 ? (
          <Button
            ref={refs.build}
            title="Build"
            icon={wandFilled}
            onClick={p.onBuild}
            aria-label={`Build the room from ${p.shots} picture${p.shots === 1 ? '' : 's'}`}
          />
        ) : null}
        {aiming ? (
          <Button
            title={room ? 'Object' : 'Room'}
            icon={room ? cubeOutline : grid9PerspectiveOutline}
            onClick={() => p.onKind(room ? 'object' : 'room')}
            aria-label={room ? 'Scan a single object instead' : 'Scan a room or area instead (up to 3 pictures)'}
          />
        ) : null}
        {phase === 'list' || phase === 'problem' ? (
          <Button
            ref={refs.newScan}
            title="New scan"
            icon={cameraBadgeAIFilled}
            onClick={p.onNewScan}
            aria-label="Take a new scan"
          />
        ) : null}
        {phase === 'problem' ? (
          <Button title="Scans" icon={bookmarkStackFilled} onClick={p.onList} aria-label="Show your scans" />
        ) : null}
        <Button
          ref={refs.back}
          title={phase === 'building' ? 'Cancel' : 'Back'}
          icon={arrowLeftOutline}
          onClick={p.onClose}
          aria-label="Back to Jarvis"
        />
      </ButtonRail>
    </>
  );
}
