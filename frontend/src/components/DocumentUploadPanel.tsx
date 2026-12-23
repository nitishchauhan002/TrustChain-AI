import { useState, type ChangeEvent } from 'react'
import { api } from '../api'
import type { ApplicantForm, DocumentExtractionResult } from '../types'

const DOC_CATEGORIES = [
  ['salary_slip', 'Salary Slip'],
  ['bank_statement', 'Bank Statement'],
  ['hr_letter', 'Employment Letter'],
  ['credit_report', 'Credit Report'],
  ['other', 'Other Financial Document'],
]

export function DocumentUploadPanel({
  onApplyExtracted,
}: {
  onApplyExtracted: (fields: Partial<ApplicantForm>) => void
}) {
  const [open, setOpen] = useState(false)
  const [category, setCategory] = useState('salary_slip')
  const [allowOcr, setAllowOcr] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [result, setResult] = useState<DocumentExtractionResult | null>(null)
  const [editableValues, setEditableValues] = useState<Record<string, string>>({})
  const [applied, setApplied] = useState(false)

  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setErr('')
    setResult(null)
    setApplied(false)
    setBusy(true)
    try {
      const res = await api.extractDocument(file, category, allowOcr)
      setResult(res)
      const map: Record<string, string> = {}
      for (const item of res.extracted_items) {
        map[item.field] = String(item.value)
      }
      setEditableValues(map)
    } catch (e2) {
      setErr((e2 as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const applyConfirmed = () => {
    if (!result) return
    const patch: Partial<ApplicantForm> = {}
    const assignStr = (k: keyof ApplicantForm) => {
      if (editableValues[k] !== undefined && editableValues[k].trim() !== '') {
        patch[k] = editableValues[k].trim() as never
      }
    }
    assignStr('applicant_name')
    assignStr('stated_income')
    assignStr('bank_avg_income')
    assignStr('credit_score')
    assignStr('existing_emi')
    assignStr('employment_years')
    assignStr('bounced_cheques')
    if (result.document_category === 'salary_slip' && patch.stated_income) patch.income_source = 'salary_slip'
    if (result.document_category === 'hr_letter' && patch.employment_years) patch.employment_source = 'hr_letter'
    onApplyExtracted(patch)
    setApplied(true)
  }

  return (
    <div className="doc-box">
      <div className="card-head-row">
        <div>
          <strong style={{ fontSize: 13.5 }}>Document Intelligence (Optional Upload)</strong>
          <div className="muted" style={{ fontSize: 12 }}>
            Extract values from PDF, PNG, JPG, or JPEG for confirmation preview. Temp files deleted immediately.
          </div>
        </div>
        <button type="button" className="btn ghost btn-sm" onClick={() => setOpen((o) => !o)}>
          {open ? 'Hide Uploader' : 'Upload Document'}
        </button>
      </div>

      {open && (
        <div className="stack" style={{ marginTop: 10 }}>
          <div className="form">
            <div className="field">
              <label htmlFor="doc-cat">Document Category</label>
              <select id="doc-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                {DOC_CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="doc-file">Select PDF / Image (max 5 MB)</label>
              <input id="doc-file" type="file" accept=".pdf,.png,.jpg,.jpeg" disabled={busy} onChange={(e) => void handleFile(e)} />
            </div>
          </div>

          <label className="check-label" style={{ fontSize: 12 }}>
            <input type="checkbox" checked={allowOcr} onChange={(e) => setAllowOcr(e.target.checked)} />
            Allow optional external Vision OCR for scanned images (requires configured vision model; otherwise parses native PDF text locally)
          </label>

          {busy && <div className="muted">Validating file signature &amp; extracting structured evidence…</div>}
          {err && <div className="err" role="alert">{err}</div>}

          {result && (
            <div className="callout neutral stack">
              <div className="card-head-row">
                <div>
                  <b>{result.filename}</b> · <span className="mono">{result.file_type}</span> ({result.page_count} page{result.page_count > 1 ? 's' : ''})
                </div>
                <span className="badge b-soft">Unverified Extracted Preview</span>
              </div>
              <p className="muted" style={{ fontSize: 12 }}>
                Method: <code>{result.extraction_mode}</code> · {result.authenticity_note}
              </p>
              {result.ocr_note && <div className="callout warn-callout" style={{ fontSize: 12 }}>{result.ocr_note}</div>}

              {result.extracted_items.length === 0 ? (
                <p className="muted" style={{ fontSize: 12.5 }}>
                  No structured numeric fields matched automatically. Enter fields manually or review extracted preview text below.
                </p>
              ) : (
                <div className="tablewrap">
                  <table>
                    <thead>
                      <tr><th>Field</th><th>Value (Editable Preview)</th><th>Page</th><th>Method</th><th>Uncertainty</th></tr>
                    </thead>
                    <tbody>
                      {result.extracted_items.map((item) => (
                        <tr key={item.field}>
                          <td><b>{item.label}</b></td>
                          <td>
                            <input
                              value={editableValues[item.field] ?? String(item.value)}
                              onChange={(e) => setEditableValues((p) => ({ ...p, [item.field]: e.target.value }))}
                              style={{ padding: '4px 8px', width: '100%' }}
                            />
                          </td>
                          <td className="mono">p.{item.page}</td>
                          <td className="mono">{item.extraction_method}</td>
                          <td><span className="badge b-unk">{item.uncertainty}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="action-row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn ghost btn-sm" onClick={() => setResult(null)}>Cancel</button>
                {result.extracted_items.length > 0 && (
                  <button type="button" className="btn btn-sm" onClick={applyConfirmed}>
                    {applied ? '✓ Applied to Form' : 'Confirm & Apply to Form'}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
