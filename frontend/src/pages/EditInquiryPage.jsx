import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api } from '../api/client.js'
import AppLayout from '../components/AppLayout.jsx'
import InquiryForm from '../components/InquiryForm.jsx'
import PageHeader from '../components/PageHeader.jsx'

// Fix wrong customer details. Uses the same form as "New inquiry".
function EditInquiryPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [inquiry, setInquiry] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)

  useEffect(() => {
    let ignore = false

    api(`/inquiries/${id}`)
      .then((data) => {
        if (!ignore) setInquiry(data.inquiry)
      })
      .catch((err) => {
        if (!ignore) setLoadError(err)
      })
      .finally(() => {
        if (!ignore) setLoading(false)
      })

    return () => {
      ignore = true
    }
  }, [id])

  // Send the version we loaded. If someone changed it since, the API answers 409
  // and the form shows "changed by someone else. Please refresh."
  // "?." is needed: the React Compiler reads inquiry.version on every render to memoize
  // this function, and while loading inquiry is still null.
  async function handleSave(values) {
    await api(`/inquiries/${id}`, {
      method: 'PATCH',
      body: { ...values, version: inquiry?.version },
    })
    navigate(`/inquiries/${id}`, { state: { message: 'Details saved.' } })
  }

  const detailPath = `/inquiries/${id}`

  return (
    <AppLayout>
      <PageHeader
        title="Edit inquiry"
        subtitle="Fix the customer details"
        backTo={detailPath}
        backLabel="Back to inquiry"
      />

      {loading && <p className="text-stone-500">Loading inquiry...</p>}

      {!loading && loadError && (
        <div className="card mx-auto max-w-md text-center">
          <h2 className="text-lg font-semibold">Could not open this inquiry</h2>
          <p className="mt-1 text-sm text-stone-500">{loadError.message}</p>
          <Link to="/" className="btn-primary mt-4">
            Go to inquiries
          </Link>
        </div>
      )}

      {!loading && inquiry && (
        <div className="card">
          <InquiryForm
            initialValues={inquiry}
            submitLabel="Save changes"
            onSubmit={handleSave}
            onCancel={() => navigate(detailPath)}
          />
        </div>
      )}
    </AppLayout>
  )
}

export default EditInquiryPage