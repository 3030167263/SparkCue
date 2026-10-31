// One introduction grammar for candidate turns and metadata filtering.
// An introduction alone never establishes a personal number or event.
const INTRO = '(?:(?:我(?:要|想|需要)?(?:再)?(?:纠正|更正)(?:一下)?)|(?:再)?(?:纠正|更正)一下|刚才(?:我)?说错了)'
export const EXPLICIT_CORRECTION = new RegExp(`^${INTRO}[，,:：\\s]`, 'u')
export const CORRECTION_INTRO_ONLY = new RegExp(`^${INTRO}$`, 'u')
