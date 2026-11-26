import type { ReactRuntime } from '../../integration/harness/slots'
// Adapted from the provided agent-workbench-reference/glow-cloud.tsx.
// Keep the original vector, springs and gaze; use the Harness React singleton.
/* The cloud: puffs that melt into one shape through a soft "goo" filter */
const PUFFS = [
  { cx: 115, cy: 93, r: 43 }, // the big puff on top
  { cx: 163, cy: 111, r: 39 }, // right
  { cx: 156, cy: 155, r: 31 }, // bottom right
  { cx: 107, cy: 155, r: 35 }, // bottom
  { cx: 72, cy: 126, r: 34 }, // left
];
/** Fills the middle between the puffs */
const CORE = { x: 80, y: 100, width: 80, height: 65 };
/** Two wide pills, close together, a little below the middle */
const EYES = { y: 106, w: 18, h: 31, left: 96.5, right: 127.5 };
const CX = 120;
const CY = 120;
const BOTTOM = 180;
/** Idle glances: straight, left, right, up and to the side, down and to the side */
const GLANCES = [
  { x: 0, y: 0 },
  { x: -1, y: 0.05 },
  { x: 1, y: -0.05 },
  { x: 0, y: 0 },
  { x: 0.65, y: -0.55 },
  { x: -0.7, y: 0.35 },
];
const about = (x: number, y: number, t: string) => `translate(${x} ${y}) ${t} translate(${-x} ${-y})`;
const directions = new Map<string, readonly [number, number]>([
  ['ArrowLeft', [-1, 0]], ['ArrowRight', [1, 0]],
  ['ArrowUp', [0, -1]], ['ArrowDown', [0, 1]],
]);
export function makeGlowCloud(React: ReactRuntime) {
  const { createElement: h, useEffect, useId, useRef } = React;
  /** A gradient stop whose color comes from a CSS variable, so the palette can change */
  const Stop = ({ offset, color, opacity }: { offset: number; color: string; opacity?: number }) => (
    h("stop", { offset: offset, style: { stopColor: `var(--ui-glw-${color})`, stopOpacity: opacity } })
  );
  return function GlowCloud() {
    const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
    const id = (name: string) => `gc${uid}-${name}`;
    const root = useRef<HTMLButtonElement | null>(null);
    const floatRef = useRef<SVGGElement | null>(null);
    const turnRef = useRef<SVGGElement | null>(null);
    const eyesRef = useRef<SVGGElement | null>(null);
    const leftEye = useRef<SVGGElement | null>(null);
    const rightEye = useRef<SVGGElement | null>(null);
    const shineRef = useRef<SVGEllipseElement | null>(null);
    const shadowRef = useRef<SVGEllipseElement | null>(null);
    useEffect(() => {
      const el = root.current;
      if (!el) return;
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const look = { x: 0, y: 0, vx: 0, vy: 0 };
      const target = { x: 0, y: 0 };
      const squish = { p: 0, v: 0 }; // click bounce
      let pointer = false;
      let nextGlance = 1.2;
      let nextBlink = 1.8;
      let blinkAt = -1;
      let blinkTwice = false;
      let winkAt = -1;
      let frame = 0;
      let last = 0;
      let time = 0;
      const blinkScale = (since: number, length = 0.16) => (since < 0 || since > length ? 1 : 1 - 0.9 * Math.sin((since / length) * Math.PI));
      const draw = () => {
        const float = still ? 0 : Math.sin(time * 1.1) * 5;
        const breathe = still ? 0 : Math.sin(time * 1.1 + Math.PI / 2) * 0.012;
        const sy = 1 + breathe - squish.p * 0.12;
        const sx = 1 - breathe + squish.p * 0.1;
        floatRef.current?.setAttribute("transform", `translate(0 ${float.toFixed(2)}) ${about(CX, BOTTOM, `scale(${sx.toFixed(4)} ${sy.toFixed(4)})`)}`);
        // Turning: the body shifts and tilts a little, the eyes move further, the shine slides the other way
        turnRef.current?.setAttribute("transform", `translate(${(look.x * 4).toFixed(2)} ${(look.y * 2).toFixed(2)}) ${about(CX, CY, `rotate(${(look.x * 2.5).toFixed(2)}) scale(${(1 - Math.abs(look.x) * 0.025).toFixed(4)} 1)`)}`);
        eyesRef.current?.setAttribute("transform", `translate(${(look.x * 12).toFixed(2)} ${(look.y * 7).toFixed(2)})`);
        shineRef.current?.setAttribute("transform", `translate(${(-look.x * 7).toFixed(2)} ${(-look.y * 3).toFixed(2)})`);
        const both = blinkAt < 0 ? 1 : Math.min(blinkScale(time - blinkAt), blinkTwice ? blinkScale(time - blinkAt - 0.26) : 1);
        const wink = blinkScale(time - winkAt, 0.34);
        const eyeY = EYES.y + EYES.h / 2;
        leftEye.current?.setAttribute("transform", about(EYES.left + EYES.w / 2, eyeY, `scale(1 ${both.toFixed(3)})`));
        rightEye.current?.setAttribute("transform", about(EYES.right + EYES.w / 2, eyeY, `scale(1 ${Math.min(both, wink).toFixed(3)})`));
        // The shadow shrinks and fades as the cloud rises
        const lift = (float + 5) / 10;
        shadowRef.current?.setAttribute("transform", about(CX, 210, `scale(${(1 - lift * 0.12).toFixed(3)} 1)`));
        shadowRef.current?.setAttribute("opacity", (0.34 - lift * 0.1).toFixed(3));
      };
      const tick = (now: number) => {
        const dt = Math.min(0.05, (now - (last || now)) / 1000);
        last = now;
        time += dt;
        if (!pointer && time > nextGlance) {
          const g = GLANCES[Math.floor(Math.random() * GLANCES.length)];
          target.x = g?.x ?? 0;
          target.y = g?.y ?? 0;
          nextGlance = time + 1.4 + Math.random() * 2.2;
        }
        if (time > nextBlink) {
          blinkAt = time;
          blinkTwice = Math.random() < 0.25;
          nextBlink = time + 2.4 + Math.random() * 3;
        }
        // Springs: the gaze settles softly, the bounce wobbles out
        look.vx += ((target.x - look.x) * 70 - look.vx * 13) * dt;
        look.vy += ((target.y - look.y) * 70 - look.vy * 13) * dt;
        look.x += look.vx * dt;
        look.y += look.vy * dt;
        squish.v += (-squish.p * 220 - squish.v * 9) * dt;
        squish.p += squish.v * dt;
        draw();
        frame = requestAnimationFrame(tick);
      };
      const start = () => {
        if (frame || still) return;
        last = 0;
        frame = requestAnimationFrame(tick);
      };
      const stop = () => {
        cancelAnimationFrame(frame);
        frame = 0;
      };
      const io = new IntersectionObserver(([e]) => (e?.isIntersecting ? start() : stop()));
      io.observe(el);
      const onMove = (e: PointerEvent) => {
        if (still || e.pointerType === 'touch') return;
        const r = el.getBoundingClientRect();
        pointer = true;
        target.x = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width - 0.5) * 2.4));
        target.y = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height - 0.5) * 2.4));
      };
      const onLeave = () => {
        pointer = false;
        target.x = 0;
        target.y = 0;
        nextGlance = time + 1.2;
      };
      const activate = () => {
        if (still) return;
        squish.p = 0.9;
        squish.v = 0;
        winkAt = time + 0.12;
      };
      const onKey = (event: KeyboardEvent) => {
        const direction = directions.get(event.key);
        if (!direction) return;
        event.preventDefault();
        event.stopPropagation();
        pointer = true;
        [target.x, target.y] = direction;
        if (still) {
          look.x = target.x;
          look.y = target.y;
          draw();
        }
      };
      const onBlur = () => {
        onLeave();
        if (still) { look.x = 0; look.y = 0; draw(); }
      };
      el.addEventListener("pointermove", onMove);
      el.addEventListener("pointerleave", onLeave);
      el.addEventListener("click", activate);
      el.addEventListener("keydown", onKey);
      el.addEventListener("blur", onBlur);
      draw();
      return () => {
        stop();
        io.disconnect();
        el.removeEventListener("pointermove", onMove);
        el.removeEventListener("pointerleave", onLeave);
        el.removeEventListener("click", activate);
        el.removeEventListener("keydown", onKey);
        el.removeEventListener("blur", onBlur);
      };
    }, []);
    const puffs = PUFFS.map((p, i) => h("circle", { key: i, ...p }));
    const eye = (x: number, ref: typeof leftEye, side: string) => {
      const pill = { x, y: EYES.y, width: EYES.w, height: EYES.h, rx: EYES.w / 2 };
      return (
        h("g", { ref: ref },
    h("rect", { ...pill, fill: `url(#${id("eye")})` }),
    h("clipPath", { id: id(`clip-${side}`) },
        h("rect", { ...pill })),
    h("rect", { ...pill, y: EYES.y + 2.5, className: "ui-glw__eye-shade", fill: "none", strokeWidth: "5", filter: `url(#${id("edge")})`, clipPath: `url(#${id(`clip-${side}`)})` }))
      );
    };
    return (
      h("button", { ref: root, className: "cpa-hero-cloud", type: "button", "aria-label": "云朵小精灵，点一下眨眼", title: "点我眨眨眼" },
    h("svg", { viewBox: "0 0 240 240", "aria-hidden": "true" },
        h("defs", null,
            h("filter", { id: id("goo"), x: "0", y: "0", width: "240", height: "240", filterUnits: "userSpaceOnUse" },
                h("feGaussianBlur", { stdDeviation: "3.5" }),
                h("feColorMatrix", { values: "1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 28 -12" })),
            h("filter", { id: id("soft"), x: "0", y: "0", width: "240", height: "240", filterUnits: "userSpaceOnUse" },
                h("feGaussianBlur", { stdDeviation: "7" })),
            h("filter", { id: id("halo"), x: "0", y: "0", width: "240", height: "240", filterUnits: "userSpaceOnUse" },
                h("feGaussianBlur", { stdDeviation: "9" })),
            h("filter", { id: id("edge"), x: "0", y: "0", width: "240", height: "240", filterUnits: "userSpaceOnUse" },
                h("feGaussianBlur", { stdDeviation: "1.6" })),
            h("filter", { id: id("shade"), x: "0", y: "0", width: "240", height: "240", filterUnits: "userSpaceOnUse" },
                h("feGaussianBlur", { stdDeviation: "5" })),
            h("g", { id: id("shape"), filter: `url(#${id("goo")})` },
                puffs,
                h("rect", { ...CORE })),
            h("mask", { id: id("mask"), maskUnits: "userSpaceOnUse", x: "0", y: "0", width: "240", height: "240" },
                h("use", { href: `#${id("shape")}`, fill: "#fff" })),
            h("linearGradient", { id: id("rim"), x1: "0", y1: "56", x2: "0", y2: "182", gradientUnits: "userSpaceOnUse" },
                h(Stop, { offset: 0, color: "rim" }),
                h(Stop, { offset: 1, color: "white" })),
            h("radialGradient", { id: id("body"), cx: "120", cy: "108", r: "78", gradientUnits: "userSpaceOnUse" },
                h(Stop, { offset: 0, color: "body-1" }),
                h(Stop, { offset: 0.6, color: "body-2" }),
                h(Stop, { offset: 1, color: "body-3" })),
            h("linearGradient", { id: id("eye"), x1: "0", y1: "0", x2: "0", y2: "1" },
                h(Stop, { offset: 0, color: "white" }),
                h(Stop, { offset: 1, color: "eye" }))),
        h("ellipse", { ref: shadowRef, className: "ui-glw__shadow", cx: CX, cy: "210", rx: "54", ry: "7", filter: `url(#${id("shade")})` }),
        h("g", { ref: floatRef, "data-cloud-body": "" },
            h("g", { ref: turnRef },
                h("use", { href: `#${id("shape")}`, className: "ui-glw__halo", filter: `url(#${id("halo")})` }),
                h("use", { href: `#${id("shape")}`, className: "ui-glw__edge", filter: `url(#${id("edge")})` }),
                h("g", { mask: `url(#${id("mask")})` },
                    h("rect", { width: "240", height: "240", fill: `url(#${id("rim")})` }),
                    h("g", { filter: `url(#${id("soft")})`, fill: `url(#${id("body")})`, transform: `translate(0 2) ${about(CX, CY, "scale(0.9 0.87)")}` },
                        puffs,
                        h("rect", { ...CORE })),
                    h("ellipse", { ref: shineRef, cx: "104", cy: "80", rx: "30", ry: "12", fill: "#fff", opacity: "0.32", filter: `url(#${id("shade")})` })),
                h("g", { ref: eyesRef, "data-cloud-eyes": "" },
                    eye(EYES.left, leftEye, "l"),
                    eye(EYES.right, rightEye, "r"))))))
    );
  }
}
