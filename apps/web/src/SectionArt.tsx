// Local vector covers stay crisp in the catalogue and in the reading column.
const groups = [
  ['computer-devices', 'networks-security'],
  ['information-encoding', 'number-systems', 'logic'],
  ['python', 'algorithms'],
  ['hardware-software'],
  ['relational-data', 'database-queries', 'technology-trends'],
  ['digital-objects', 'web-design'],
]

const art = [
  <g key="chip">
    <path d="M21 46v14l39 21 39-21V46" fill="#4632a0"/>
    <path d="M60 23 99 45 60 67 21 45Z" fill="#9376fa"/>
    {[0,1,2,3,4].map(i => <path key={i} d={`M${27+7*i} ${55+4*i}v9l-8 4 M${93-7*i} ${55+4*i}v9l8 4`} stroke="#9eeeea" strokeWidth="3" fill="none"/>)}
    <path d="M32 39v9l28 16 28-16v-9" fill="#2e2368"/>
    <path d="m60 23 28 16-28 16-28-16Z" fill="#cfc6ff"/>
    <path d="m60 30 16 9-16 9-16-9Z" fill="#6753d1"/>
    <path d="M60 23V7m-9 21V13m18 15V13" stroke="#fff" opacity=".65" strokeDasharray="3 4" />
  </g>,
  <g key="binary" transform="rotate(-10 60 50)">
    {['1010','0110','1101'].map((row,i)=><g key={row} transform={`translate(${18+i*4} ${15+i*24})`}>
      <rect width="78" height="23" rx="6" fill="#064558"/>
      <rect width="78" height="20" rx="6" fill={i===1?'#a6ffda':'#e5fafa'}/>
      <text x="11" y="16" letterSpacing="6" fontFamily="monospace" fontSize="16" fontWeight="bold" fill="#144450">{row}</text>
    </g>)}
  </g>,
  <g key="code" transform="rotate(7 60 50)">
    <rect x="20" y="21" width="80" height="65" rx="9" fill="#453088"/>
    <rect x="20" y="15" width="80" height="65" rx="9" fill="#ffddb4"/>
    <path d="M20 33h80v38q0 9-9 9H29q-9 0-9-9Z" fill="#272450"/>
    <path d="M34 24h1m8 0h1m8 0h1" stroke="#c5574c" strokeWidth="5" strokeLinecap="round"/>
    <path d="m34 47 11 10-11 9m20 0h20" fill="none" stroke="#85ffd9" strokeWidth="5" strokeLinecap="round"/>
  </g>,
  <g key="layers">
    {[0,1,2].map(i=><g key={i} transform={`translate(0 ${-17*i})`}>
      <path d="M21 65v6l39 21 39-21v-6" fill="#164988"/>
      <path d="m60 44 39 21-39 21-39-21Z" fill={['#699efe','#a1e1ff','#effbff'][i]}/>
    </g>)}
    <path d="m60 18 11 6-11 6-11-6Zm-14 8 11 6-11 6-11-6Zm27 0 11 6-11 6-11-6ZM60 34l11 6-11 6-11-6Z" fill="#3283d9"/>
  </g>,
  <g key="database">
    {[0,1,2].map(i=><g key={i} transform={`translate(0 ${-19*i})`}>
      <path d="M29 62v15a31 11 0 0 0 62 0V62" fill="#5c349f"/>
      <path d="M29 62v11a31 11 0 0 0 62 0V62" fill="#bd94fa"/>
      <ellipse cx="60" cy="62" rx="31" ry="11" fill="#f1ddff"/>
      <circle cx="78" cy="74" r="2.2" fill="#fff"/>
    </g>)}
    <ellipse cx="60" cy="24" rx="20" ry="6" fill="#d0abff"/>
  </g>,
  <g key="window">
    <rect x="17" y="15" width="79" height="62" rx="8" fill="#6c2854"/>
    <rect x="17" y="11" width="79" height="62" rx="8" fill="#fff0df"/>
    <rect x="24" y="22" width="39" height="43" rx="4" fill="#fd9e83"/>
    <path d="m24 57 18-19 11 13 10-5v18H24Z" fill="#cd536d"/>
    <circle cx="52" cy="32" r="5" fill="#ffefab"/>
    <path d="M70 26h18M70 35h14M70 44h10" stroke="#913b6d" strokeWidth="4" strokeLinecap="round"/>
    <path d="m68 50 4 34 9-9 9 13 7-6-10-12 13-4Z" fill="#3b2552" stroke="white" strokeLinejoin="round" strokeWidth="2"/>
  </g>,
]
const palettes = ['#5448a8', '#076b77', '#af533e', '#2365a7', '#8340ac', '#aa4062']

export function SectionArt({ code }: { code: string }) {
  const index = Math.max(0, groups.findIndex(group => group.includes(code)))
  return <svg aria-hidden="true" className="section-art" viewBox="0 0 120 100" style={{backgroundColor: palettes[index]}}>
    <circle cx="70" cy="10" r="88" fill="#fff" opacity=".09"/>
    <circle cx="40" cy="80" r="65" fill="#fff" opacity=".08"/>
    <ellipse cx="60" cy="88" rx="36" ry="6" opacity=".15"/>
    {art[index]}
    <path fill="#fff9ca" d="m105 7 2 6 6 2-6 2-2 6-2-6-6-2 6-2ZM13 70l1.5 5 5 1.5-5 1.5-1.5 5-1.5-5-5-1.5 5-1.5Z"/>
  </svg>
}

