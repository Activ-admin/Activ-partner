-- Earlier onboarding uploads defaulted to reviewed before the first venue approval.
UPDATE partner_venue_legal_documents AS d
SET aadhaar_pending_review = NULLIF(trim(d.aadhaar_card_url), '') IS NOT NULL,
    pan_pending_review = NULLIF(trim(d.pan_card_url), '') IS NOT NULL,
    gst_pending_review = NULLIF(trim(d.gstin_doc_url), '') IS NOT NULL
FROM venues AS v
WHERE v.id = d.venue_id AND v.deleted_at IS NULL
  AND v.status = 'DRAFT' AND v.approved_at IS NULL
  AND NOT (d.aadhaar_pending_review OR d.pan_pending_review OR d.gst_pending_review)
  AND COALESCE(d.aadhaar_card_url, d.pan_card_url, d.gstin_doc_url) IS NOT NULL;
