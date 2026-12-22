import type { EventSpec } from '../game/career';
import type { Summary } from '../game/drive';
import { classOf, levelInfo, progress, prOf } from '../game/progress';
import { setStage } from '../core/renderer';
import { ui as sfx } from '../core/audio';
import { fmtNum, h, mount, setBackdrop } from './dom';
import { icon } from './icons';
import { openMusic } from './music';
import { openSettings } from './settings';

/** Navigation targets; main.ts fills these in (avoids import cycles). */
export type Tab = 'home' | 'career' | 'garage' | 'events' | 'profile';
export const nav = {
  landing: () => {},
  tab: (_t: Tab, _arg?: string) => {},
  prerace: (_id: string) => {},
  free: (_city?: string) => {},
  drive: (_spec: EventSpec, _vehicle: string) => {},
  results: (_s: Summary) => {},
};

const TABS: { id: Tab; label: string; ic: string }[] = [
  { id: 'home', label: 'Home', ic: 'home' },
  { id: 'career', label: 'Career', ic: 'flag' },
  { id: 'garage', label: 'Garage', ic: 'wrench' },
  { id: 'events', label: 'Events', ic: 'star' },
  { id: 'profile', label: 'Profile', ic: 'user' },
];

export function topBar(): HTMLElement {
  const li = levelInfo();
  return h('div.tbar', {},
    h('button.lvl', { 'aria-label': `Level ${li.level}`, style: `--p:${Math.round(li.pct * 100)}%`, onclick: () => { sfx.tap(); nav.tab('profile'); } }, h('b', {}, String(li.level))),
    h('div.res', {}, h('span.coin-pill', {}, icon('coin', 16), h('b.num', { id: 'coins' }, fmtNum(progress.coins))), h('span.gem-pill', {}, icon('gem', 15), h('b.num', { id: 'gems' }, fmtNum(progress.gems)))),
    h('div.spacer'),
    h('button.cbtn.sm', { 'aria-label': 'Music', onclick: () => openMusic() }, icon('music', 18)),
    h('button.cbtn.sm', { 'aria-label': 'Settings', onclick: () => openSettings() }, icon('gear', 18)),
  );
}

export function vehicleBadge(id = progress.vehicle): HTMLElement {
  const pr = prOf(id);
  return h('span.pr', {}, h('i', { class: `cls ${classOf(pr)}` }, classOf(pr)), h('b.num', {}, String(pr)), ' PR');
}

/**
 * Standard tab screen: top bar, scrolling content, tabs (bottom bar in
 * portrait, side rail in landscape). The frame survives a tab change; only the
 * content is swapped, so the bar never flickers and its marker can slide.
 */
export function shell(tab: Tab, content: HTMLElement, opts: { stage?: boolean; backdrop?: HTMLElement | null; cls?: string } = {}): HTMLElement {
  if (!opts.stage) setStage(null);
  setBackdrop(opts.backdrop ?? (opts.stage ? null : h('div.ambient')));
  document.body.className = `menu${opts.stage ? ' stage3d' : ''}`;
  const at = TABS.findIndex((t) => t.id === tab);
  const body = h('div.tcontent', { 'data-tab': tab }, content);
  if (opts.stage) {
    // portrait: the vehicle drifts up and fades as the page scrolls over it
    const gl = document.getElementById('gl')!;
    body.addEventListener('scroll', () => {
      const y = body.scrollTop;
      gl.style.transform = y > 0 ? `translateY(${-y * 0.4}px)` : '';
      gl.style.opacity = y > 0 ? String(Math.max(0.12, 1 - y / (body.clientHeight * 0.4))) : '';
    }, { passive: true });
  }
  let screen = document.querySelector<HTMLElement>('#ui > .screen.tabbed');
  if (screen) {
    const from = +(screen.style.getPropertyValue('--at') || 0);
    screen.querySelector('.tbar')!.replaceWith(topBar());
    body.style.setProperty('--from', String(Math.sign(at - from)));
    screen.querySelector('.tcontent')!.replaceWith(body);
  } else {
    const bar = h('nav.tabs', { 'aria-label': 'Main' }, h('i.mark', { 'aria-hidden': 'true' }), ...TABS.map((t) => h('button', { 'data-id': t.id, 'aria-label': t.label, onclick: () => { if (!bar.querySelector(`[data-id=${t.id}].on`)) { sfx.tap(); nav.tab(t.id); } } }, icon(t.ic, 21), h('span', {}, t.label))));
    screen = h('div.screen.tabbed', {}, topBar(), body, bar);
    mount(screen);
  }
  screen.className = `screen tabbed ${opts.cls ?? ''}`.trim();
  screen.style.setProperty('--at', String(at));
  screen.querySelectorAll<HTMLElement>('.tabs button').forEach((b) => {
    const on = b.dataset.id === tab;
    b.classList.toggle('on', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  return screen;
}
