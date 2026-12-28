-- The text of every dish, once. The last line is a dish that Selma changes in
-- the middle of the chapter.
SELECT DISTINCT concat_ws(': ', name, description)
FROM delivery.menu_items
UNION
SELECT 'Lentil soup: Warm red lentil soup with lemon, mild enough for children';
