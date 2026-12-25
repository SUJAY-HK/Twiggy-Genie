UPDATE users
SET address = jsonb_build_object('line', 'Sample address — ' || city || ' city centre')
WHERE email IS NOT NULL AND (address IS NULL OR NULLIF(btrim(address ->> 'line'), '') IS NULL);

ALTER TABLE group_orders ADD COLUMN delivery_city TEXT;
ALTER TABLE group_orders ADD COLUMN delivery_address JSONB;

WITH destinations AS (
  SELECT g.id, COALESCE(o.quote #>> '{destination,city}', r.city) AS city,
    COALESCE(
      NULLIF(o.quote #> '{destination,address}', 'null'::jsonb),
      CASE WHEN u.city = r.city THEN u.address END,
      jsonb_build_object('line', 'Sample address — ' || r.city || ' city centre')
    ) AS address
  FROM group_orders g JOIN users u ON u.id = g.host_id JOIN restaurants r ON r.id = g.restaurant_id
  LEFT JOIN orders o ON o.id = g.order_id
)
UPDATE group_orders AS g
SET delivery_city = d.city, delivery_address = d.address
FROM destinations d WHERE d.id = g.id;

ALTER TABLE group_orders ALTER COLUMN delivery_city SET NOT NULL;
ALTER TABLE group_orders ALTER COLUMN delivery_address SET NOT NULL;
