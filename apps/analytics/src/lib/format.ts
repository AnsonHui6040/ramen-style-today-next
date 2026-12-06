export const percent = (value: number) => `${(value * 100).toFixed(1)}%`
export const decimal = (value: number | null, digits = 2) => (value === null ? '—' : value.toFixed(digits))
export const integer = (value: number) => value.toLocaleString('en-US')
export const shortId = (id: string) => id.slice(0, 8)
