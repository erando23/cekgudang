// Decorative SVGs use only static paths. Accessible names stay in the adjacent text.
function stockMark() {
  return `<svg class="stock-mark" viewBox="0 0 40 40" aria-hidden="true">
    <rect width="40" height="40" rx="13" fill="#008553"/>
    <path fill="#fff" d="m20 6 13 7-13 7-13-7zM7 16l11.5 6.3V35L7 28.5z"/>
    <path fill="#99f4b8" d="M21.5 22.3 33 16v12.5L21.5 35z"/>
    <path fill="#ff972e" d="m13 9.8 4-2.2 13 7v7l-4 2.2v-7z"/>
  </svg>`;
}

function cafeScene() {
  return `<svg class="cafe-scene" viewBox="0 0 360 140" aria-hidden="true">
    <circle cx="270" cy="48" r="38" fill="#ffad3a"/>
    <path fill="#fff" d="M15 57q1-12 14-12a19 19 0 0 1 37-3q16-3 18 15zm170-32q1-9 11-9a13 13 0 0 1 25-2q13-1 15 11z"/>
    <path fill="#acf1b9" d="M0 129V99q40-44 96-11t122-1q86-41 142 3v39z"/>
    <path fill="#51c77d" d="M0 137V99q31-25 44 5 22-23 40 6l186-2q4-40 36-22 18-34 54-11v62z"/>
    <path fill="#fff5db" d="M76 53h161v77H76z"/>
    <path fill="#ffbc7b" d="M237 53h35v77h-35z"/>
    <path fill="#184637" d="M71 45h206v10H71zM91 77h78v40H91zm91 0h39v54h-39z"/>
    <path fill="#78dfb5" d="M96 81h31v30H96zm36 0h32v30h-32zm55 1h29v31h-29z"/>
    <path fill="#cbffdb" d="m97 106 21-25h7l-25 30h-3zm36-6 16-19h7l-23 28zm56-1 14-17h7l-21 26z"/>
    <rect x="108" y="16" width="94" height="32" rx="9" fill="#008451"/>
    <path fill="#fff" d="M140 24h23v7q0 10-12 10t-11-10z"/>
    <path stroke="#fff" stroke-width="3" d="M163 26q13 0 2 8h-3"/>
    <path fill="#ed402d" d="M77 48h161l12 20H65z"/>
    ${Array.from({length:9},(_,i)=>`<path d="M${77+i*18} 48h18l${(i-3)*2.5} 18v1a10.25 9 0 0 1-20.5 0v-1z" fill="${i%2 ? "#fff8e4" : "#ef422d"}"/>`).join("")}
    <path fill="#ffae44" d="M238 48h35l10 18h-34z"/>
    <path fill="#174330" d="M74 116h99v5H74zM40 130h277v5H40z"/>
    <path fill="#008849" d="M60 113Q29 90 39 83q11-4 20 18-8-35 4-34 12 3 1 32 17-25 24-15 3 15-23 29z"/>
    <path fill="#ff603d" d="M45 107h32l-4 23H49z"/>
    ${[[231,100],[268,100],[249,70]].map(([x,y])=>`<g transform="translate(${x} ${y})"><rect width="36" height="29" rx="3" fill="#ffb04d"/><path fill="#fa8947" d="M25 0h11v29H25z"/><path fill="#fff4c2" d="M10 0h7v11l-4-2-3 2z"/><rect x="4" y="20" width="11" height="4" fill="#fff"/></g>`).join("")}
    <path stroke="#fff" stroke-width="2.5" d="M311 19v10m-5-5h10M51 16v8m-4-4h8"/>
  </svg>`;
}

function pageSymbol(key) {
  return `<span aria-hidden="true" class="page-symbol">${icons[key]}</span>`;
}
