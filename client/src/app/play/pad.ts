import { Component, ElementRef, computed, input, output, signal, viewChild } from '@angular/core';
import { LIMB, MAX_LEAN, NEUTRAL_PAD, limbPoints, padToAngles } from '../game/ik';
import { PART_INFO, PartId, isArm, isLeg } from '../game/models';

export interface PadValue {
  x: number;
  y: number;
  grip: boolean;
}

const VIEW = 200; // SVG units across the pad

/**
 * One limb's touch pad. Drag where you want the foot or hand; the drawing shows the limb
 * bending the way the creature's will. Letting go relaxes the limb.
 */
@Component({
  selector: 'app-pad',
  template: `
    <div class="label">
      <span>{{ info().icon }} {{ info().label }}</span>
      <small>{{ info().hint }}</small>
    </div>
    <div class="area">
    <div
      #surface
      class="surface"
      [class.active]="touching()"
      [style.--c]="color()"
      (pointerdown)="down($event)"
      (pointermove)="move($event)"
      (pointerup)="up($event)"
      (pointercancel)="up($event)"
      (lostpointercapture)="up($event)"
    >
      <svg [attr.viewBox]="'0 0 ' + VIEW + ' ' + VIEW" preserveAspectRatio="none" aria-hidden="true">
        @if (kind() === 'leg') {
          <line x1="0" [attr.y1]="rootY()" [attr.x2]="VIEW" [attr.y2]="rootY()" class="guide" />
        }
        @if (kind() === 'arm') {
          <circle [attr.cx]="VIEW / 2" [attr.cy]="VIEW / 2" [attr.r]="VIEW * 0.45" class="guide" />
        }
        @if (kind() === 'core') {
          <line x1="20" [attr.y1]="VIEW / 2" [attr.x2]="VIEW - 20" [attr.y2]="VIEW / 2" class="guide" />
          <g [attr.transform]="'rotate(' + coreTilt() + ' ' + VIEW / 2 + ' ' + VIEW * 0.75 + ')'">
            <rect [attr.x]="VIEW / 2 - 18" [attr.y]="VIEW * 0.3" width="36" [attr.height]="VIEW * 0.45" rx="14" class="body" />
            <circle [attr.cx]="VIEW / 2" [attr.cy]="VIEW * 0.24" r="17" class="body" />
          </g>
        } @else {
          <polyline [attr.points]="limbPath()" class="limb" />
          <circle [attr.cx]="limbEnd().x" [attr.cy]="limbEnd().y" r="9" class="end" [class.gripping]="value().grip" />
          <circle [attr.cx]="rootX()" [attr.cy]="rootY()" r="6" class="root" />
        }
        @if (touching()) {
          <circle [attr.cx]="fingerX()" [attr.cy]="fingerY()" r="14" class="finger" />
        }
      </svg>
      <span class="corner left">{{ kind() === 'core' ? '◀ lean back' : 'back' }}</span>
      <span class="corner right">{{ kind() === 'core' ? 'lean forward ▶' : 'forward' }}</span>
    </div>
    </div>
    @if (kind() === 'arm') {
      <button
        class="grab"
        [class.on]="value().grip"
        [style.--c]="color()"
        (pointerdown)="grip(true, $event)"
        (pointerup)="grip(false, $event)"
        (pointercancel)="grip(false, $event)"
        (pointerleave)="grip(false, $event)"
        (contextmenu)="$event.preventDefault()"
      >
        {{ value().grip ? '✊ HOLDING' : '✋ GRAB' }}
      </button>
    }
  `,
  styleUrl: './pad.scss',
})
export class Pad {
  readonly part = input.required<PartId>();
  readonly color = input('#ffcc33');
  readonly changed = output<PadValue>();

  protected readonly VIEW = VIEW;
  private readonly surface = viewChild.required<ElementRef<HTMLElement>>('surface');

  protected readonly value = signal<PadValue>({ ...NEUTRAL_PAD, grip: false });
  protected readonly touching = signal(false);
  private pointerId: number | null = null;

  protected readonly info = computed(() => PART_INFO[this.part()]);
  protected readonly kind = computed(() => (isLeg(this.part()) ? 'leg' : isArm(this.part()) ? 'arm' : 'core'));

  protected readonly fingerX = computed(() => ((this.value().x + 1) / 2) * VIEW);
  protected readonly fingerY = computed(() => ((1 - this.value().y) / 2) * VIEW);

  /** Legs hang from the top edge of the pad; arms swing around its middle. */
  protected readonly rootX = computed(() => VIEW / 2);
  protected readonly rootY = computed(() => (this.kind() === 'leg' ? VIEW * 0.06 : VIEW / 2));
  private readonly unit = computed(() =>
    this.kind() === 'leg' ? (VIEW * 0.9) / (LIMB.thigh + LIMB.shin) : (VIEW * 0.45) / (LIMB.upperArm + LIMB.forearm),
  );

  private readonly points = computed(() => {
    const v = this.value();
    const angles = padToAngles(this.part(), v.x, v.y);
    const leg = this.kind() === 'leg';
    const { joint, end } = limbPoints(angles, leg ? LIMB.thigh : LIMB.upperArm, leg ? LIMB.shin : LIMB.forearm);
    const u = this.unit();
    const toPad = (p: { x: number; y: number }) => ({ x: this.rootX() + p.x * u, y: this.rootY() - p.y * u });
    return { joint: toPad(joint), end: toPad(end) };
  });

  protected readonly limbEnd = computed(() => this.points().end);
  protected readonly limbPath = computed(() => {
    const { joint, end } = this.points();
    return `${this.rootX()},${this.rootY()} ${joint.x},${joint.y} ${end.x},${end.y}`;
  });
  protected readonly coreTilt = computed(() => (this.value().x * MAX_LEAN * 180) / Math.PI);

  protected down(e: PointerEvent) {
    if (this.pointerId !== null) return;
    this.pointerId = e.pointerId;
    this.surface().nativeElement.setPointerCapture(e.pointerId);
    this.touching.set(true);
    this.track(e);
  }

  protected move(e: PointerEvent) {
    if (e.pointerId === this.pointerId) this.track(e);
  }

  protected up(e: PointerEvent) {
    if (e.pointerId !== this.pointerId) return;
    this.pointerId = null;
    this.touching.set(false);
    const rest = this.kind() === 'core' ? { x: 0, y: 0 } : NEUTRAL_PAD;
    this.emit({ ...this.value(), ...rest });
  }

  protected grip(on: boolean, e: PointerEvent) {
    e.preventDefault();
    if (this.value().grip !== on) this.emit({ ...this.value(), grip: on });
  }

  private track(e: PointerEvent) {
    const r = this.surface().nativeElement.getBoundingClientRect();
    const x = clamp(((e.clientX - r.left) / r.width) * 2 - 1);
    const y = clamp(1 - ((e.clientY - r.top) / r.height) * 2);
    this.emit({ ...this.value(), x, y: this.kind() === 'core' ? 0 : y });
  }

  private emit(v: PadValue) {
    this.value.set(v);
    this.changed.emit(v);
  }
}

const clamp = (v: number) => Math.max(-1, Math.min(1, v));
