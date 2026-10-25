import assert from 'node:assert/strict'

/** Check the rendered foreground against its composed ancestor surface. */
export async function assertTextContrast(locator, minimum = 4.5) {
  const ratios = await locator.evaluateAll(nodes => {
    const parse = value => { const n = value.match(/[\d.]+/g)?.map(Number); return n?.length >= 3 ? [...n.slice(0, 3), n[3] ?? 1] : [0, 0, 0, 0] }
    const blend = (a, b) => a.slice(0, 3).map((v, i) => v * a[3] + b[i] * (1 - a[3])).concat(1)
    const light = c => c.slice(0, 3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0)
    return nodes.filter(n => n.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })).map(node => {
      const layers = []
      for (let n = node; n; n = n.parentElement) layers.push(parse(getComputedStyle(n).backgroundColor))
      const back = layers.reverse().reduce((b, a) => blend(a, b), [255, 255, 255, 1])
      const style=getComputedStyle(node), fill=style.webkitTextFillColor
      const a = light(blend(parse(fill && fill !== 'currentcolor' ? fill : style.color), back)), b = light(back)
      return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
    })
  })
  assert(ratios.length, '没有可见文字可供对比度检查')
  assert(ratios.every(ratio => ratio >= minimum), `文字对比度低于 ${minimum}:1：${JSON.stringify(ratios)}`)
  return ratios
}
