INSERT INTO "partner_service_questions" (
  id, service_category_id, question, type, placeholder, max_length,
  is_required, sort_order, updated_at
)
SELECT gen_random_uuid(), category.id, 'Activity Description', 'TEXTAREA',
  'Describe your cricket facilities, playing format, and available equipment.',
  150, TRUE, 1, NOW()
FROM "partner_service_categories" AS category
WHERE category.slug = 'cricket'
  AND NOT EXISTS (
    SELECT 1
    FROM "partner_service_questions" AS existing
    WHERE existing.service_category_id = category.id
      AND lower(trim(existing.question)) = 'activity description'
  );
