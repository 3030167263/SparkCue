import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

const [, , imagePath, outputPath] = process.argv
if (!imagePath || !outputPath) {
  throw new Error('Usage: node create-mixed-pdf-fixture.mjs <fixture.jpg> <output.pdf>')
}

const jpeg = await readFile(path.resolve(imagePath))
const objects = [
  Buffer.from('<< /Type /Catalog /Pages 2 0 R >>', 'ascii'),
  Buffer.from('<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>', 'ascii'),
  Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', 'ascii'),
  Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', 'ascii'),
  stream(Buffer.from('BT /F1 18 Tf 64 720 Td (Page 1: native text layer) Tj 0 -36 Td /F1 13 Tf (Native text extraction should handle this page.) Tj ET', 'ascii')),
  Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im1 7 0 R >> >> /Contents 8 0 R >>', 'ascii'),
  imageStream(jpeg, 1500, 720),
  stream(Buffer.from('q 540 0 0 259.2 36 266.4 cm /Im1 Do Q', 'ascii'))
]

const chunks = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'binary')]
const offsets = [0]
for (let index = 0; index < objects.length; index += 1) {
  offsets.push(Buffer.concat(chunks).length)
  chunks.push(Buffer.from(`${index + 1} 0 obj\n`, 'ascii'), objects[index], Buffer.from('\nendobj\n', 'ascii'))
}
const xrefOffset = Buffer.concat(chunks).length
chunks.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, 'ascii'))
for (const offset of offsets.slice(1)) {
  chunks.push(Buffer.from(`${String(offset).padStart(10, '0')} 00000 n \n`, 'ascii'))
}
chunks.push(Buffer.from(
  `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  'ascii'
))

await mkdir(path.dirname(path.resolve(outputPath)), { recursive: true })
await writeFile(path.resolve(outputPath), Buffer.concat(chunks))

function stream(content) {
  return Buffer.concat([
    Buffer.from(`<< /Length ${content.length} >>\nstream\n`, 'ascii'),
    content,
    Buffer.from('\nendstream', 'ascii')
  ])
}

function imageStream(content, width, height) {
  return Buffer.concat([
    Buffer.from(
      `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${content.length} >>\nstream\n`,
      'ascii'
    ),
    content,
    Buffer.from('\nendstream', 'ascii')
  ])
}
