ALTER TABLE "partner_venue_legal_documents"
    ADD COLUMN "aadhaar_pending_review" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "pan_pending_review" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "gst_pending_review" BOOLEAN NOT NULL DEFAULT false;
