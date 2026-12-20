/**
 * Scroll-driven storytelling with GSAP + ScrollTrigger.
 *
 * A single master timeline (0 → 100) holds:
 *  - the numeric progress tween read by the 3D stage / 2D fallback
 *  - every scene-copy entrance and exit, synchronized with the particle story
 *
 * Because everything lives on one scrubbed timeline, scrolling backward
 * reverses the whole film, including the text.
 */
export function createStory({ reducedMotion = false } = {}) {
  const gsap = window.gsap;
  const ScrollTrigger = window.ScrollTrigger;

  if (!gsap || !ScrollTrigger) {
    throw new Error('GSAP and ScrollTrigger must be loaded before the story starts.');
  }

  gsap.registerPlugin(ScrollTrigger);

  const $ = (selector) => document.querySelector(selector);
  const state = { value: 0 };
  let rawProgress = 0;

  const copies = {
    s0: $('[data-copy="opening"]'),
    s1: $('[data-copy="scene-1"]'),
    s2: $('[data-copy="scene-2"]'),
    s3: $('[data-copy="scene-3"]'),
    s4: $('[data-copy="scene-4"]'),
    s5: $('[data-copy="scene-5"]'),
  };
  const finalParts = {
    kicker: $('[data-copy="scene-5"] .kicker'),
    blessing: $('.blessing'),
    greeting: $('.greeting'),
    brands: $('#brands'),
    replay: $('#final-replay'),
  };
  const cta = $('#fortune-cta');

  if (!copies.s1 || !copies.s5 || !cta) {
    throw new Error('Story markup is incomplete.');
  }

  // Initial hidden states (also prevents any flash before the timeline runs)
  gsap.set(Object.values(copies), { autoAlpha: 0 });
  gsap.set(Object.values(finalParts), { autoAlpha: 0 });
  gsap.set(cta, { autoAlpha: 0 });
  // The opening title is the first frame, visible before any scroll.
  if (copies.s0) gsap.set(copies.s0, { autoAlpha: 1, y: 0 });

  const timeline = gsap.timeline({
    defaults: { ease: 'none' },
    scrollTrigger: {
      trigger: '#experience',
      start: 'top top',
      end: 'bottom bottom',
      scrub: reducedMotion ? true : 0.65,
      invalidateOnRefresh: true,
      onUpdate(self) {
        rawProgress = self.progress;
      },
    },
  });

  // 0 → 1 over the full scroll range
  timeline.to(state, { value: 1, duration: 100, ease: 'none' }, 0);

  /**
   * Scene copy: fade/slide in at inAt (timeline units), hold, then slide away.
   */
  function addCopy(element, inAt, inDuration, outAt, outDuration) {
    timeline.fromTo(
      element,
      { autoAlpha: 0, y: 30 },
      { autoAlpha: 1, y: 0, duration: inDuration, ease: 'power2.out', immediateRender: true },
      inAt
    );
    if (outAt !== null && outDuration > 0) {
      timeline.to(
        element,
        { autoAlpha: 0, y: -24, duration: outDuration, ease: 'power1.in' },
        outAt
      );
    }
  }

  // Opening — visible at progress 0, fades as the pomegranate assembles
  if (copies.s0) {
    timeline.to(copies.s0, { autoAlpha: 0, y: -26, duration: 4.2, ease: 'power1.in' }, 7.4);
  }

  // Scene 1 — 12..20 (begins as the opening fades into the pomegranate)
  addCopy(copies.s1, 11.6, 4.6, 15.8, 3.8);

  // Scene 2 — 20..39
  addCopy(copies.s2, 22.2, 4.8, 34.2, 4.0);

  // Scene 3 — 39..62
  addCopy(copies.s3, 41.4, 5.0, 57.4, 4.2);

  // Scene 4 — 62..84. The CTA fades in as the book finishes opening.
  addCopy(copies.s4, 64.2, 4.4, 81.6, 2.8);
  // The book appears closed first; «گرفتن فال» is offered as soon as it settles.
  timeline.fromTo(
    cta,
    { autoAlpha: 0, y: 14 },
    { autoAlpha: 1, y: 0, duration: 2.8, ease: 'power2.out', immediateRender: true },
    66.6
  );

  // Scene 5 — 84..100: greeting and branding assemble as the dawn rises
  addCopy(copies.s5, 86.2, 4.4, null, 0);

  // The final sentence waits until the sun is clearly above the horizon.
  timeline
    .fromTo(
      finalParts.kicker,
      { autoAlpha: 0, y: 14 },
      { autoAlpha: 1, y: 0, duration: 2.8, ease: 'power2.out', immediateRender: true },
      87.4
    )
    .fromTo(
      finalParts.blessing,
      { autoAlpha: 0, y: 18 },
      { autoAlpha: 1, y: 0, duration: 4.0, ease: 'power2.out', immediateRender: true },
      90.4
    )
    .fromTo(
      finalParts.greeting,
      { autoAlpha: 0, y: 24, scale: 0.97 },
      { autoAlpha: 1, y: 0, scale: 1, duration: 4.4, ease: 'power2.out', immediateRender: true },
      92.4
    )
    .fromTo(
      finalParts.brands,
      { autoAlpha: 0, y: 14 },
      { autoAlpha: 1, y: 0, duration: 3.2, ease: 'power2.out', immediateRender: true },
      94.0
    )
    .fromTo(
      finalParts.replay,
      { autoAlpha: 0, y: 10 },
      { autoAlpha: 1, y: 0, duration: 2.2, ease: 'power2.out', immediateRender: true },
      95.0
    );

  /** Jump to the top without smooth-scroll animation. */
  function scrollToTop() {
    const root = document.documentElement;
    const previous = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    window.scrollTo(0, 0);
    root.scrollTop = 0;
    document.body.scrollTop = 0;
    root.style.scrollBehavior = previous;
    ScrollTrigger.update();
  }

  function refresh() {
    ScrollTrigger.refresh();
  }

  return {
    timeline,
    getProgress() {
      return state.value;
    },
    getRawProgress() {
      return rawProgress;
    },
    scrollToTop,
    refresh,
    destroy() {
      if (timeline.scrollTrigger) timeline.scrollTrigger.kill();
      timeline.kill();
    },
  };
}
