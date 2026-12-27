const palette = [
  ['#f9fbff', '#d7e3fc', '#b1c6ec', '#94afde'],
  ['#75e9ff', '#12b7fa', '#059de9', '#1379da'],
  ['#448bff', '#2651fa', '#1b46d8', '#1034b0'],
  ['#71f3dc', '#30d5cf', '#19bcb8', '#149fbe'],
  ['#9893ff', '#645aff', '#5346df', '#4338c8'],
]

function Tile({ x, y, color }: { x: number, y: number, color: number }) {
  return <g transform={`translate(${x} ${y})`}>
    <path fill={palette[color][2]} d="M-75 0h150v16q0 4-6 7L7 56q-7 4-14 0l-62-33q-6-3-6-7Z" />
    <path fill={palette[color][3]} d="M0 0h75v16q0 4-6 7L7 56q-3 2-7 2Z" />
    <path fill={`url(#tile${color})`} stroke="#fff" strokeOpacity=".6"
      d="M-69 -6 -7 -39Q0 -43 7 -39L69 -6Q81 0 69 6L7 39Q0 43 -7 39L-69 6Q-81 0 -69 -6Z" />
  </g>
}

export function Artwork() {
  return <svg viewBox="0 0 580 480" className="art" aria-hidden="true">
    <defs>
      {palette.map(([a, b], i) => <linearGradient key={i} id={`tile${i}`} x1="0" y1="1" x2="1" y2="0">
        <stop stopColor={a} /><stop offset="1" stopColor={b} />
      </linearGradient>)}
      <filter id="shadow" x="-60%" y="-100%" width="220%" height="320%">
        <feGaussianBlur stdDeviation="16" />
      </filter>
      <pattern id="grid" width="84" height="45" patternUnits="userSpaceOnUse">
        <path d="M0 0L84 45M84 0L0 45" fill="none" stroke="#a5bbe6" strokeWidth=".8" />
      </pattern>
      <radialGradient id="edge">
        <stop offset=".52" stopColor="white"/><stop offset="1" stopColor="white" stopOpacity="0"/>
      </radialGradient>
      <mask id="fade"><ellipse cx="290" cy="245" rx="304" ry="239" fill="url(#edge)" /></mask>
    </defs>
    <path fill="url(#grid)" mask="url(#fade)" d="M0 0H580V480H0Z"/>
    <path filter="url(#shadow)" fill="#224bb9" opacity=".22" d="M54 289L290 163L526 289L290 415Z" />
    <g transform="translate(290 255)">
      {[0,1,2,3,4].map(row => <g key={row}>
        {[-2,-1,0,1,2].map(col => {
          const i = (row + col) / 2
          const j = row - i
          if (!Number.isInteger(i) || i < 0 || i > 2 || j < 0 || j > 2) return null
          const x = col * 84, y = (row - 2) * 45
          const color = [[0,1,0],[0,2,4],[3,0,0]][i][j]
          if (color === 2) return <g key={col}>
            <path fill="#cbd9fa" stroke="#4574ea" strokeDasharray="5 4" d="M-76 0L0 -41L76 0L0 41Z" />
            <path stroke="#3561ea" strokeWidth="1.3" strokeDasharray="4 5" d="M-74 0v-122M74 0v-122M0 41v-122" />
          </g>
          return <Tile key={col} x={x} y={y} color={color} />
        })}
      </g>)}
      <g className="floating">
        <Tile x={0} y={-133} color={2}/>
        <path transform="translate(0 -133) scale(1 .54) rotate(-45)" d="M-15 -14L-29 0L-15 14M15 -14L29 0L15 14M6 -20L-6 20"
          fill="none" stroke="white" strokeLinecap="round" strokeLinejoin="round" strokeWidth="5" />
      </g>
    </g>
  </svg>
}
