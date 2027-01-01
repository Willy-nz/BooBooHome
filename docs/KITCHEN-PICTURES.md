# Pictures for the Fridge page

A list for whoever draws them. Save them in `server/public/kitchen`, with exactly these names. Anything not drawn yet keeps its plain icon, so they can come a few at a time.

Work on a branch called `fridge-pictures`, made from `main` (or from `fridge` if `main` has no `server/src/stock.js` yet). Add pictures only: don't change any code, and don't put in any picture of anyone's real house, family or fridge.

## One style for all of them

Warm, softly painted, a little rounded, like a good children's picture book. Light from the top left. No words, brands, logos, faces or people.

PNG or WebP both work to draw in. The finished files must be `.webp`.

## The insides

The fridge is a slim brushed-steel one with the freezer on top. The steel outside is already drawn by the page. These are only the **empty** insides, seen straight on, filling the whole picture edge to edge: no door, no outside, no food.

| File | Size | What |
|---|---|---|
| `freezer.webp` | 1600 x 500 | Pale, frosty blue-white. Two rows of exactly equal height, with one shelf across the middle. |
| `fridge.webp` | 1600 x 1000 | Bright, cool white. Four rows of exactly equal height: three glass shelves, then a clear veg drawer as the bottom row. |
| `bar.webp` | 1000 x 1200 | The bar freezer, a small plain white one. Four clear, frosty pull-out drawers, one above the other, each exactly the same height, each with a wide moulded handle near its top edge and white plastic between them. Seen straight on, no door. |
| `pantry.webp` | 1200 x 1200 | White cabinet. Four rows of exactly equal height, each ending in a white shelf. |

- Food sits on the bottom edge of each row, so draw each shelf right on the line between two rows.
- Keep them plain and light: dark writing goes on top.
- They get stretched to fit different screens. Leave out round lights, dials and anything else that looks wrong when it's stretched.

Done (0.13.1): `fridge.webp`, `freezer.webp` and `bar.webp`, cut from drawings of the whole open fridge and freezer. `pantry.webp` (0.14.1, white like the real one) the same way. Still to draw: the food.

## The food

In `server/public/kitchen/food`. Each is 512 x 512 with a see-through background, one thing in the middle nearly filling the square, sitting flat at the bottom. It has to be easy to tell what it is at the size of a thumbnail.

- `leftovers.webp`: a lidded container of leftovers
- `peanut-butter.webp`: an open jar of peanut butter
- `tin.webp`: a plain food tin
- `ice-cream.webp`: a tub of ice cream
- `ham.webp`: sliced ham
- `bacon.webp`: rashers of bacon
- `chicken.webp`: raw chicken pieces on a tray
- `mince.webp`: raw mince on a tray
- `fish.webp`: a fish fillet
- `meat.webp`: a raw steak
- `milk.webp`: a bottle of milk
- `cream.webp`: a small bottle of cream
- `yoghurt.webp`: a pot of yoghurt
- `butter.webp`: a block of butter
- `soft-cheese.webp`: a tub of soft white cheese
- `cheese.webp`: a wedge of cheese
- `eggs.webp`: a few eggs in a carton
- `dip.webp`: a bowl of hummus
- `tofu.webp`: a block of tofu
- `salad.webp`: a bowl of salad
- `greens.webp`: leafy spinach
- `broccoli.webp`: broccoli
- `mushrooms.webp`: mushrooms
- `carrots.webp`: carrots
- `cucumber.webp`: a cucumber
- `capsicum.webp`: a red capsicum
- `corn.webp`: a corn cob
- `peas.webp`: peas in a pod
- `tomatoes.webp`: tomatoes
- `avocado.webp`: a halved avocado
- `strawberries.webp`: strawberries
- `blueberries.webp`: blueberries
- `grapes.webp`: grapes
- `bananas.webp`: bananas
- `apples.webp`: apples
- `citrus.webp`: an orange and a lemon
- `stone-fruit.webp`: a peach and a plum
- `melon.webp`: a slice of melon
- `potatoes.webp`: potatoes
- `onions.webp`: onions
- `bread.webp`: a loaf of bread
- `juice.webp`: a carton of juice
- `jam.webp`: a jar of jam
- `sauce.webp`: a bottle of sauce
- `paste.webp`: a small jar of curry paste
- `grains.webp`: a jar of pasta and rice
- `snacks.webp`: a bowl of crackers
- `hot-drinks.webp`: a tin of tea or coffee
- `drinks.webp`: a can of drink
- `other.webp`: a plain paper bag of groceries
