/** A folded sheet, projected onto a 640 x 420 drawing board.
 * Both edges, the typeset lines and the underlining share the same surface.
 * The model is an illustration; none of its marks encode research results. */
const { PI, sin, cos, min, max, exp } = Math
const tau = PI * 2
type Point = [number, number]
type Surface = (u: number, v: number) => Point

export function createBook(ctx: CanvasRenderingContext2D) {
  let time = 0
  let turn = .19
  let push = 0
  let tilt = 0
  let lastX = .5
  let pulse: { x: number; y: number; age: number; tap: boolean } | undefined
  const path = (points: Point[], fill: string | CanvasGradient | null, stroke: string, width: number) => {
    ctx.beginPath()
    for (const p of points) ctx.lineTo(...p)
    if (fill) {
      ctx.closePath()
      ctx.fillStyle = fill
      ctx.fill()
    }
    if (width) {
      ctx.lineWidth = width
      ctx.strokeStyle = stroke
      ctx.stroke()
    }
  }
  function line(sheet: Surface, v: number, from = 0, to = 1, steps = 20) {
    return Array.from({ length: steps + 1 }, (_, i) => sheet(from + (to - from) * i / steps, v))
  }
  function disturb(x: number, y: number, tap: boolean) {
    if (pulse?.tap && !tap && pulse.age < .35) return
    const direction = x / 640 - lastX
    lastX = x / 640
    tilt = max(-1, min(1, direction * 15 + (lastX - .5) * 2))
    if (tap) push = .92
    pulse = { x, y, age: 0, tap }
  }
  function draw(dt: number, width: number, day: boolean) {
    if (ctx.canvas.width !== width) {
      ctx.canvas.width = width
      ctx.canvas.height = Math.round(width * 420 / 640)
    }
    time += dt
    const ease = 1 - exp(-dt * 4)
    turn += dt * .255 + push * ease
    push *= 1 - ease
    tilt *= exp(-dt * 2.8)
    if (pulse) {
      pulse.age += dt
      if (pulse.age > (pulse.tap ? 1.05 : .62)) pulse = undefined
    }
    const blue = day ? '#1843c4' : '#92afff'
    const shade = day ? '#092779' : '#183375'
    const edge = day ? '#4169de' : '#b1c6ff'
    const paper = day ? '#fcfdff' : '#132345'
    const half = day ? '#ccdaff' : '#294687'
    const wash = day ? '#789bfd' : '#577eea'
    const marker = '#ffc43a'
    ctx.setTransform(width / 640, 0, 0, ctx.canvas.height / 420, 0, 0)
    ctx.clearRect(0, 0, 640, 420)
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'

    // Cobalt stipple like the registration marks on an untrimmed proof.
    ctx.fillStyle = blue
    for (let y = 30; y < 378; y += 16) {
      for (let x = 24; x < 632; x += 16) {
        const r = ((x - 339) / 316) ** 2 + ((y - 211) / 191) ** 2
        if (r > 1.16 || (y > 194 && r < .44)) continue
        ctx.globalAlpha = .28 * (1.2 - r)
        ctx.fillRect(x, y, 1.65, 1.65)
      }
    }
    ctx.globalAlpha = .55
    for (const [x, y] of [[88, 110], [568, 78], [582, 334], [120, 366]]) {
      path([[x - 6,y],[x + 6,y]], null, blue, .95)
      path([[x,y - 6],[x,y + 6]], null, blue, .95)
    }
    ctx.globalAlpha = 1
    ctx.save()
    ctx.translate(321, 314)
    ctx.rotate(.112)
    ctx.scale(1, .295)
    const shadow = ctx.createRadialGradient(0,0,8,0,0,284)
    shadow.addColorStop(0, day ? '#3159c757' : '#03061cba')
    shadow.addColorStop(1,'#3452ad00')
    ctx.fillStyle = shadow
    ctx.fillRect(-290,-290,580,580)
    ctx.restore()

    ctx.save()
    ctx.translate(320, 0)
    ctx.rotate(tilt * .014)
    ctx.translate(-320, 2.5 * sin(time * 1.6))
    const spine = (v: number) => 320 - (v - .5) * 106
    const surface = (side: number, height: number, rise: number, fan: number): Surface => (u,v) => {
      const x = side * 217 * u
      const arch = Math.sin(PI * u) * (rise + 3 * (v - .5))
      return [spine(v) + x, 206 + v * 151 + x * .135 - height - arch - u * fan]
    }
    const sheet = (f: Surface, color: string | CanvasGradient, outline: string, weight: number) => {
      path([...line(f,0), ...line(f,1,1,0)], color, outline, weight)
    }
    // Raised paper edges, dark endpapers, and a narrow cloth bookmark.
    for (const side of [-1, 1]) {
      const cover = surface(side, 2, 12, 14)
      sheet(cover, shade, shade, 13)
      sheet(surface(side, 7, 12, 14), blue, blue, 11)
      for (let j = 0; j < 8; j++) {
        const f = surface(side, 10 + 2.8 * j, 14 + j * 2, 13 + j * 1.4)
        sheet(f, j % 2 ? half : paper, blue, 1.28)
      }
      if (side === 1) {
        const f = surface(1, 27, 22, 17)
        path([f(.48,.82), f(.58,.82), f(.58,1), [371,387],[362,377],[350,383], f(.48,1)], marker, '#c78917', .7)
      }
    }
    // The plane of the flying leaf gradually rolls over the spine. A page's
    // leading and trailing corners arrive at different times, like thin paper.
    const page = (angle: number, index: number, printed: boolean) => {
      const side = cos(angle) >= 0 ? 1 : -1
      const lift = sin(angle)
      const wave = .055 * sin(2.2 * time + index * 1.31) + tilt * .21
      const f: Surface = (u, v) => {
        const a = angle + lift * ((.5 - u) * .66 + (v - .5) * .20 + wave * u)
        const x = 216 * u * cos(a)
        const z = 30 + 156 * u * sin(a) + (29 - 16 * lift) * sin(PI * u) + u * (1 - lift) * 15
        return [spine(v) + x + sin(PI * u) * lift * 13, 206 + v * 151 + x * .135 - z]
      }
      const origin = f(0,.55), tip = f(1,.55)
      const g = ctx.createLinearGradient(...origin,...tip)
      g.addColorStop(0, blue)
      g.addColorStop(.17, wash)
      g.addColorStop(.43, half)
      g.addColorStop(.84, paper)
      g.addColorStop(1, half)
      sheet(f, g, blue, 1.65)
      ctx.globalAlpha = .52
      path(line(f,.973), null, edge, .8)
      path(line(f,.018), null, edge, .8)
      if (printed) {
        // Typographic texture follows the curl, including the animated underline.
        const left = side > 0 ? .19 : .89
        const right = side > 0 ? .88 : .17
        for (let row=0; row<16; row++) {
          if (row === 2 || row === 9) continue
          const length = row === 0 ? .48 : row === 1 ? .29 : row === 8 ? .73 : .96 + .037 * sin(row * 61)
          const v = .12 + row * .049
          ctx.globalAlpha = row <= 1 ? .88 : .44
          path(line(f,v,left,left + (right-left) * length,12),null, blue, row === 0 ? 5 : row === 1 ? 2.1 : 1.25)
        }
        const scan = (time * .3 + .12 * index) % 1
        const length = min(1, scan * 4) * .66
        ctx.globalAlpha = min(1, 4 * (1 - scan)) * .95
        path(line(f,.414,left,left + (right - left) * length), null, marker, 7)
        path(line(f,.41,left,left + (right - left) * length), null, shade, 1.5)
      }
      ctx.globalAlpha = 1
    }
    for (const side of [0,1]) {
      for (let j=0; j<5; j++) {
        const a = .075 + .026 * j + .017 * j * j
        page(side ? PI-a : a, j + side * 5, j === 4)
      }
    }
    const leaves = [0, 1 / 3, 2 / 3].map(offset => {
      const phase = (turn + offset) % 1
      // Begin and end underneath the outer printed leaves.
      return .388 + (PI - .776) * (phase - .48 * sin(tau * phase) / tau)
    })
    leaves.sort((a,b) => sin(a)-sin(b)).forEach(a => page(a, 11, true))
    ctx.restore()

    // A transient highlighter follows the cursor. Tapping also turns the page.
    if (pulse) {
      const progress = pulse.age / (pulse.tap ? 1.05 : .62)
      const len = (pulse.tap ? 111 : 70) * min(1,progress * 6 + .34)
      ctx.globalAlpha = (1 - progress) ** 1.3
      ctx.save()
      ctx.translate(pulse.x,pulse.y)
      ctx.rotate(-.13)
      path([[-len*.46,0],[len*.55,0]],null,marker,pulse.tap ? 16 : 10)
      path([[-len*.5,4],[len*.58,1]],null,'#ffdf5c',3)
      ctx.restore()
      ctx.globalAlpha = 1
    }
  }
  return { draw, disturb }
}
