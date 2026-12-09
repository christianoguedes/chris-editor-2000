/**
 * Compositions like the ones the editor and the agent produce, for the
 * sequence read/write tests (test/hf-edit.test.ts).
 */

/** The red box of test/hyperframes.test.ts (everything on one line, like the agent writes small ones). */
export const CAIXA = `<!doctype html><html><head><meta charset="UTF-8"/><script src="gsap.min.js"></script>
<style>html,body{margin:0;width:1080px;height:1920px;overflow:hidden;background:transparent}#box{position:absolute;left:100px;top:300px;width:300px;height:300px;background:#ff0000}</style></head>
<body><div id="root" data-composition-id="main" data-start="0" data-duration="2" data-width="1080" data-height="1920">
<div id="box"></div>
<script>window.__timelines=window.__timelines||{};var tl=gsap.timeline({paused:true});tl.from("#box",{x:-400,duration:0.5});tl.set({},{},2);window.__timelines["main"]=tl;</script>
</div></body></html>`;

/** A lower third: bar, name and role (declared variables), a whoosh sound, a CSS pulse and a loop the editor cannot edit. */
export const TARJA = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <script src="gsap.min.js"></script>
  <style>
    html, body { margin: 0; width: 1080px; height: 1920px; overflow: hidden; background: transparent; }
    #barra { position: absolute; left: 60px; top: 1500px; width: 760px; height: 150px; background: #0d2428; border-radius: 12px; }
    #nome { position: absolute; left: 100px; top: 1515px; margin: 0; font: 800 64px sans-serif; color: #ffffff; }
    #cargo { position: absolute; left: 100px; top: 1595px; margin: 0; font: 500 40px sans-serif; color: #fc831e; }
    .ponto { position: absolute; left: 780px; top: 1560px; width: 24px; height: 24px; border-radius: 50%; background: #fc831e; animation: pulsar 1s infinite; }
    @keyframes pulsar { from { transform: scale(1); } to { transform: scale(1.4); } }
  </style>
</head>
<body>
  <div id="root" data-composition-id="tarja" data-start="0" data-duration="5" data-width="1080" data-height="1920"
       data-composition-variables='[{"id":"nome","type":"string","label":"Nome","default":"Ana Souza"},{"id":"cargo","type":"string","label":"Cargo","default":"Reitora"}]'>
    <div id="barra" class="clip" data-start="0" data-duration="5" data-track-index="0"></div>
    <h1 id="nome" class="clip" data-start="0.3" data-duration="4.4" data-track-index="1">Ana Souza</h1>
    <p id="cargo" class="clip" data-start="0.5" data-duration="4.2" data-track-index="2">Reitora</p>
    <div class="ponto"></div>
    <audio id="whoosh" src="whoosh.mp3" data-start="0" data-duration="1.2" data-track-index="3" data-volume="0.8"></audio>
    <script>
      // Lower third: the bar grows from the left, then the name and the role rise.
      window.__timelines = window.__timelines || {};
      const tl = gsap.timeline({ paused: true });
      tl.from("#barra", { scaleX: 0, transformOrigin: "left center", duration: 0.5, ease: "power3.out" }, 0);
      tl.from("#nome", { y: 40, duration: 0.5, ease: "power2.out" }, 0.3);
      tl.to("#cargo", { keyframes: { "0%": { y: 30, opacity: 0 }, "100%": { y: 0, opacity: 1 } }, duration: 0.5 }, 0.5);
      // Exit: generated in a loop (read-only in the editor).
      ["#nome", "#cargo"].forEach((sel, i) => tl.to(sel, { opacity: 0, duration: 0.3 }, 4.4 + i * 0.1));
      window.__timelines["tarja"] = tl;
    </script>
  </div>
</body>
</html>
`;
