import Papa from 'papaparse'

export interface CsvFileRecords {
  readonly fileName: string
  readonly records: Record<string, string>[]
  readonly parseErrors: readonly string[]
}

/** Parses an uploaded CSV in chunks so large exports do not block the page. */
export function readCsvFile(file: File): Promise<CsvFileRecords> {
  return new Promise((resolve, reject) => {
    const records: Record<string, string>[] = []
    const parseErrors: string[] = []
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: 'greedy',
      chunkSize: 1024 * 512,
      chunk: (result) => {
        records.push(...result.data)
        for (const error of result.errors.slice(0, 20 - parseErrors.length)) {
          parseErrors.push(`row ${(error.row ?? 0) + 2}: ${error.message}`)
        }
      },
      complete: () => resolve({ fileName: file.name, records, parseErrors }),
      error: (error) => reject(error),
    })
  })
}
