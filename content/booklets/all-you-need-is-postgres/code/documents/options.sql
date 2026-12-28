-- Chapter 6: menu_items.options, one document per dish, filled with invented
-- options. The same ones on every run, since they depend only on the ids.
\set ON_ERROR_STOP on
SET search_path = delivery;
SET client_min_messages = warning;

ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS options jsonb;

BEGIN;
UPDATE menu_items SET options = NULL WHERE options IS NOT NULL;

-- What is true of a dish wherever it's cooked. Allergens say who should not
-- eat it. The last column names the choices that a restaurant may offer.
CREATE TEMP TABLE dish_facts (
  name      text PRIMARY KEY,
  diet      text[] NOT NULL,
  allergens text[] NOT NULL,
  spice     smallint NOT NULL,
  choices   text[] NOT NULL
) ON COMMIT DROP;

INSERT INTO dish_facts (name, diet, allergens, spice, choices) VALUES
  ('Margherita pizza', '{vegetarian}', '{gluten,milk}', 0, '{size,crust,toppings}'),
  ('Pizza diavola', '{}', '{gluten,milk}', 2, '{size,crust,toppings}'),
  ('Quattro formaggi pizza', '{vegetarian}', '{gluten,milk}', 0, '{size,crust,toppings}'),
  ('Mushroom risotto', '{vegetarian}', '{milk}', 0, '{cheese}'),
  ('Lasagne', '{}', '{egg,gluten,milk}', 0, '{size}'),
  ('Spaghetti carbonara', '{}', '{egg,gluten,milk}', 0, '{pasta,cheese}'),
  ('Penne arrabbiata', '{vegan,vegetarian}', '{gluten}', 2, '{pasta,cheese}'),
  ('Gnocchi with pesto', '{vegetarian}', '{gluten,milk,nuts}', 0, '{cheese}'),
  ('Minestrone', '{vegan,vegetarian}', '{celery,gluten}', 0, '{size,bread}'),
  ('Caprese salad', '{vegetarian}', '{milk}', 0, '{dressing,bread}'),
  ('Aubergine parmigiana', '{vegetarian}', '{gluten,milk}', 0, '{size}'),
  ('Osso buco', '{}', '{celery,gluten}', 0, '{side}'),
  ('Focaccia', '{vegan,vegetarian}', '{gluten}', 0, '{dip}'),
  ('Bruschetta', '{vegan,vegetarian}', '{gluten}', 0, '{pieces}'),
  ('Linguine with clams', '{}', '{gluten,shellfish}', 0, '{pasta}'),
  ('Chicken milanese', '{}', '{egg,gluten}', 0, '{side}'),
  ('Tiramisu', '{vegetarian}', '{egg,gluten,milk}', 0, '{size}'),
  ('Panna cotta', '{}', '{milk}', 0, '{on top}'),
  ('Lemon sorbet', '{vegan,vegetarian}', '{}', 0, '{scoops}'),
  ('Affogato', '{vegetarian}', '{milk}', 0, '{coffee}'),
  ('Butter chicken', '{}', '{milk,nuts}', 1, '{heat,side}'),
  ('Lamb biryani', '{}', '{milk}', 2, '{heat,size}'),
  ('Palak paneer', '{vegetarian}', '{milk}', 1, '{heat,side}'),
  ('Chana masala', '{vegan,vegetarian}', '{}', 2, '{heat,side}'),
  ('Dal tadka', '{vegan,vegetarian}', '{mustard}', 1, '{heat,side}'),
  ('Chicken vindaloo', '{}', '{mustard}', 3, '{side}'),
  ('Vegetable korma', '{vegan,vegetarian}', '{nuts}', 0, '{side}'),
  ('Tandoori chicken', '{}', '{milk}', 2, '{pieces,dip}'),
  ('Rogan josh', '{}', '{milk}', 3, '{heat,side}'),
  ('Aloo gobi', '{vegan,vegetarian}', '{}', 1, '{heat,side}'),
  ('Masala dosa', '{vegan,vegetarian}', '{mustard}', 1, '{dip}'),
  ('Samosa', '{vegan,vegetarian}', '{gluten}', 1, '{pieces,dip}'),
  ('Onion bhaji', '{vegan,vegetarian}', '{}', 1, '{pieces,dip}'),
  ('Garlic naan', '{vegetarian}', '{gluten,milk}', 0, '{}'),
  ('Raita', '{vegetarian}', '{milk}', 0, '{size}'),
  ('Fish curry', '{}', '{fish,mustard}', 2, '{heat,side}'),
  ('Mango lassi', '{vegetarian}', '{milk}', 0, '{size,sugar}'),
  ('Gulab jamun', '{vegetarian}', '{gluten,milk}', 0, '{pieces}'),
  ('Basmati rice', '{vegan,vegetarian}', '{}', 0, '{size}'),
  ('Prawn madras', '{}', '{mustard,shellfish}', 3, '{heat,side}'),
  ('Tonkotsu ramen', '{}', '{egg,gluten,soy}', 0, '{noodles,bowl}'),
  ('Miso ramen', '{}', '{egg,gluten,soy}', 0, '{noodles,bowl,heat}'),
  ('Salmon nigiri', '{}', '{fish,soy}', 0, '{wasabi}'),
  ('Tuna maki', '{}', '{fish,soy}', 0, '{wasabi}'),
  ('Vegetable tempura', '{vegetarian}', '{egg,gluten,soy}', 0, '{pieces}'),
  ('Chicken katsu curry', '{}', '{egg,gluten,soy}', 1, '{heat,rice}'),
  ('Gyoza', '{}', '{gluten,sesame,soy}', 0, '{pieces,dip}'),
  ('Udon soup', '{}', '{fish,gluten,soy}', 0, '{bowl}'),
  ('Soba noodles', '{}', '{fish,gluten,soy}', 0, '{wasabi}'),
  ('Beef teriyaki', '{}', '{gluten,sesame,soy}', 0, '{rice}'),
  ('Okonomiyaki', '{}', '{egg,fish,gluten,soy}', 0, '{}'),
  ('Miso soup', '{}', '{fish,soy}', 0, '{}'),
  ('Edamame', '{vegan,vegetarian}', '{soy}', 0, '{salt}'),
  ('Yakitori', '{}', '{gluten,soy}', 0, '{pieces}'),
  ('Sashimi plate', '{}', '{fish,soy}', 0, '{wasabi,rice}'),
  ('Tofu donburi', '{vegan,vegetarian}', '{gluten,sesame,soy}', 0, '{rice}'),
  ('Seaweed salad', '{vegan,vegetarian}', '{sesame,soy}', 0, '{}'),
  ('Mochi', '{vegan,vegetarian}', '{}', 0, '{pieces}'),
  ('Matcha ice cream', '{vegetarian}', '{egg,milk}', 0, '{scoops}'),
  ('Prawn yaki udon', '{}', '{gluten,shellfish,soy}', 1, '{heat}'),
  ('Fish tacos', '{}', '{fish,gluten}', 1, '{salsa,tortilla}'),
  ('Tacos al pastor', '{}', '{}', 1, '{salsa,tortilla}'),
  ('Beef burrito', '{}', '{gluten,milk}', 1, '{salsa,extras}'),
  ('Bean burrito', '{vegan,vegetarian}', '{gluten}', 1, '{salsa,extras}'),
  ('Chicken enchiladas', '{}', '{milk}', 2, '{salsa}'),
  ('Cheese quesadilla', '{vegetarian}', '{gluten,milk}', 0, '{salsa,tortilla,extras}'),
  ('Pozole', '{}', '{}', 1, '{size,heat}'),
  ('Tortilla soup', '{vegetarian}', '{milk}', 1, '{size,extras}'),
  ('Mole poblano', '{}', '{nuts,sesame}', 2, '{side}'),
  ('Chilaquiles', '{vegetarian}', '{egg,milk}', 2, '{salsa}'),
  ('Guacamole', '{vegan,vegetarian}', '{}', 0, '{size}'),
  ('Nachos', '{vegetarian}', '{milk}', 2, '{size,extras}'),
  ('Chilli con carne', '{}', '{}', 3, '{heat,side}'),
  ('Carnitas', '{}', '{}', 0, '{salsa,tortilla}'),
  ('Elote', '{vegetarian}', '{milk}', 1, '{pieces}'),
  ('Ceviche', '{}', '{fish}', 1, '{size}'),
  ('Churros', '{vegetarian}', '{gluten,milk}', 0, '{pieces,on top}'),
  ('Tres leches cake', '{vegetarian}', '{egg,gluten,milk}', 0, '{}'),
  ('Horchata', '{vegan,vegetarian}', '{}', 0, '{size,sugar}'),
  ('Cactus salad', '{vegan,vegetarian}', '{}', 0, '{dressing}'),
  ('Adana kebab', '{}', '{}', 2, '{heat,bread}'),
  ('Iskender kebab', '{}', '{gluten,milk}', 1, '{size}'),
  ('Chicken shish', '{}', '{}', 0, '{side,sauce}'),
  ('Lahmacun', '{}', '{gluten}', 1, '{pieces,heat}'),
  ('Cheese pide', '{vegetarian}', '{gluten,milk}', 0, '{size}'),
  ('Lentil soup', '{vegan,vegetarian}', '{}', 0, '{size,bread}'),
  ('Stuffed vine leaves', '{vegan,vegetarian}', '{}', 0, '{pieces}'),
  ('Hummus', '{vegan,vegetarian}', '{sesame}', 0, '{size,bread}'),
  ('Aubergine salad', '{vegan,vegetarian}', '{}', 0, '{bread}'),
  ('Manti', '{}', '{gluten,milk}', 1, '{size}'),
  ('Falafel wrap', '{vegan,vegetarian}', '{gluten,sesame}', 0, '{sauce,heat}'),
  ('Doner plate', '{}', '{milk}', 0, '{side,sauce}'),
  ('Menemen', '{vegetarian}', '{egg}', 1, '{bread}'),
  ('Kofte', '{}', '{egg,gluten}', 0, '{side}'),
  ('Shepherd salad', '{vegan,vegetarian}', '{}', 0, '{dressing}'),
  ('Borek', '{vegetarian}', '{egg,gluten,milk}', 0, '{pieces}'),
  ('Baklava', '{vegetarian}', '{gluten,milk,nuts}', 0, '{pieces}'),
  ('Kunefe', '{vegetarian}', '{gluten,milk,nuts}', 0, '{size,on top}'),
  ('Ayran', '{vegetarian}', '{milk}', 0, '{size}'),
  ('Lamb chops', '{}', '{}', 0, '{side}');

-- Restaurants do the same thing in different ways, so a choice has variants.
-- A price is what the offer adds to the dish.
CREATE TEMP TABLE choice_variants (
  name    text NOT NULL,
  variant int NOT NULL,
  pick    text NOT NULL,
  offers  text[] NOT NULL,
  prices  numeric[] NOT NULL,
  PRIMARY KEY (name, variant)
) ON COMMIT DROP;

INSERT INTO choice_variants (name, variant, pick, offers, prices) VALUES
  ('size', 0, 'one', '{regular,large}', '{0,3.50}'),
  ('size', 1, 'one', '{small,large,for two}', '{0,2.50,8.00}'),
  ('crust', 0, 'one', '{thin,thick}', '{0,1.00}'),
  ('crust', 1, 'one', '{thin,gluten-free}', '{0,2.50}'),
  ('crust', 2, 'one', '{sourdough,cheese-filled}', '{0,3.00}'),
  ('toppings', 0, 'any', '{rocket,olives,egg}', '{1.00,1.00,1.50}'),
  ('toppings', 1, 'any', '{mushrooms,extra cheese}', '{1.50,2.00}'),
  ('pasta', 0, 'one', '{as on the menu,wholemeal}', '{0,0}'),
  ('pasta', 1, 'one', '{as on the menu,gluten-free}', '{0,1.50}'),
  ('cheese', 0, 'any', '{parmesan}', '{0.50}'),
  ('cheese', 1, 'any', '{parmesan,burrata}', '{0,4.00}'),
  ('bread', 0, 'one', '{none,flat bread}', '{0,1.00}'),
  ('bread', 1, 'one', '{flat bread,gluten-free}', '{0,1.50}'),
  ('dressing', 0, 'one', '{olive oil,on the side}', '{0,0}'),
  ('side', 0, 'one', '{rice,salad}', '{0,0}'),
  ('side', 1, 'one', '{rice,naan,chips}', '{0,1.50,2.00}'),
  ('dip', 0, 'any', '{yoghurt,chilli}', '{0.80,0.80}'),
  ('sauce', 0, 'any', '{garlic,tahini}', '{0,0.50}'),
  ('sauce', 1, 'one', '{none,house sauce}', '{0,0}'),
  ('scoops', 0, 'one', '{one,two,three}', '{0,2.50,4.50}'),
  ('pieces', 0, 'one', '{4,8}', '{0,5.00}'),
  ('pieces', 1, 'one', '{3,6,12}', '{0,4.00,9.50}'),
  ('coffee', 0, 'one', '{espresso,decaf}', '{0,0}'),
  ('heat', 0, 'one', '{mild,medium,hot}', '{0,0,0}'),
  ('heat', 1, 'one', '{as it comes,extra hot}', '{0,0.50}'),
  ('sugar', 0, 'one', '{normal,half,none}', '{0,0,0}'),
  ('noodles', 0, 'one', '{firm,normal,soft}', '{0,0,0}'),
  ('noodles', 1, 'one', '{wheat,rice}', '{0,1.00}'),
  ('bowl', 0, 'any', '{egg,extra pork,second noodles}', '{1.50,3.50,2.00}'),
  ('bowl', 1, 'any', '{egg,corn}', '{2.00,1.00}'),
  ('wasabi', 0, 'one', '{with,without}', '{0,0}'),
  ('rice', 0, 'one', '{white,brown}', '{0,0.80}'),
  ('salt', 0, 'one', '{sea salt,chilli salt,none}', '{0,0,0}'),
  ('salsa', 0, 'one', '{green,red,habanero}', '{0,0,0.50}'),
  ('salsa', 1, 'any', '{pico de gallo,roasted chilli}', '{0,0.80}'),
  ('tortilla', 0, 'one', '{corn,wheat}', '{0,0}'),
  ('extras', 0, 'any', '{guacamole,sour cream}', '{2.00,1.00}'),
  ('extras', 1, 'any', '{guacamole,egg,jalapenos}', '{2.50,1.50,0.50}'),
  ('on top', 0, 'any', '{clotted cream,pistachios}', '{1.50,1.00}'),
  ('on top', 1, 'any', '{vanilla ice cream,chocolate}', '{2.00,0}');

-- Some restaurants are cheaper than others. An offer that adds nothing has no
-- price in its document.
CREATE TEMP TABLE restaurant_choices ON COMMIT DROP AS
SELECT r.id AS restaurant_id, v.name,
       jsonb_build_object('name', v.name, 'pick', v.pick, 'of', o.offers) AS choice
FROM restaurants AS r
JOIN (
  SELECT *, count(*) OVER (PARTITION BY name) AS variants FROM choice_variants
) AS v ON v.variant = r.id / 7 % v.variants
CROSS JOIN LATERAL (
  SELECT jsonb_agg(
           CASE WHEN u.price = 0 THEN jsonb_build_object('name', u.offer)
           ELSE jsonb_build_object('name', u.offer, 'price',
                  round(u.price * (8 + r.id / 5 % 5) / 10, 1)::numeric(10, 2)) END
           ORDER BY u.position) AS offers
  FROM unnest(v.offers, v.prices) WITH ORDINALITY AS u (offer, price, position)
) AS o;

-- One restaurant in 29 never filled in the form. NULL says that we don't know.
UPDATE menu_items AS m
SET options = d.document
FROM (
  SELECT i.id,
         jsonb_build_object('allergens', f.allergens, 'spice', f.spice)
         || CASE WHEN f.diet <> '{}' THEN jsonb_build_object('diet', f.diet) ELSE '{}' END
         || CASE WHEN count(c.choice) > 0
              THEN jsonb_build_object('choices', jsonb_agg(c.choice ORDER BY w.position))
              ELSE '{}' END AS document
  FROM menu_items AS i
  JOIN dish_facts AS f ON f.name = i.name
  LEFT JOIN LATERAL unnest(f.choices) WITH ORDINALITY AS w (name, position)
    ON (i.restaurant_id * 3 + i.id * 5 + w.position) % 8 <> 0
  LEFT JOIN restaurant_choices AS c
    ON c.restaurant_id = i.restaurant_id AND c.name = w.name
  WHERE i.restaurant_id % 29 <> 0
  GROUP BY i.id, f.name
) AS d
WHERE d.id = m.id;

COMMIT;
VACUUM (ANALYZE) menu_items;
