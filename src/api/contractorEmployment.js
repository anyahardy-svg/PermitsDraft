export async function reportContractorNoLongerEmployed({ contractorId, email }) {
  const response = await fetch('/api/report-contractor-no-longer-employed', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contractorId, email }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Failed to report employment status');
  }
  return data;
}