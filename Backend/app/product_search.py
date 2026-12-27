"""Catalog search vocabulary. Each line contains interchangeable shopping terms."""
import re
import unicodedata
from difflib import get_close_matches

GROUPS = """
smartphone|mobile|mobile phone|cell phone|handset|android phone|phone
iphone|apple phone|ios phone
television|tv|smart tv|led tv
refrigerator|fridge
air conditioner|ac|air conditioning
laptop|notebook computer|portable computer
desktop|pc|personal computer
earphones|headphones|handsfree|headset|earbuds
bluetooth speaker|wireless speaker|portable speaker
charger|charging adapter|mobile charger|adapter
cable|usb cable|charging wire|data cable
power bank|portable charger|battery pack
smartwatch|smart watch|fitness watch
memory card|sd card|microsd card
pendrive|usb drive|flash drive|pen drive
keyboard|typing keyboard
mouse|computer mouse|wireless mouse
printer|printing machine
monitor|computer screen
router|wifi router|wi fi router|internet router
camera|digital camera|dslr
gaming console|playstation|xbox
t shirt|tshirt|tee
shirt|formal shirt|casual shirt
jeans|denim pants
trousers|pants|formal pants
shorts|half pants|short pants
hoodie|hooded sweatshirt
jacket|outerwear
sweater|pullover
shoes|footwear|sneakers
sports shoes|running shoes|athletic shoes|training shoes|athletic footwear
slippers|flip flops
handbag|ladies bag
backpack|rucksack|daypack|school bag|student bag
wallet|billfold|money purse
sunglasses|shades|sun glasses
cap|baseball cap
saree|sari
kurta|kurti
leggings|stretch pants
dress|one piece
sofa|couch|settee
bed|cot|bedstead
wardrobe|almirah|cupboard|closet
table|desk
pillow|head pillow
bedsheet|bed sheet
blanket|quilt|comforter
curtains|drapes
carpet|rug
bucket|pail
water bottle|flask
pressure cooker|cooker
frying pan|skillet
kettle|electric kettle
mixer grinder|mixer
juicer|juice extractor
microwave|microwave oven
gas stove|gas burner|cooktop
dinner set|crockery set
dustbin|garbage bin|trash can
mop|cleaning mop
vacuum cleaner|dust cleaner
face wash|facial cleanser|face cleanser
moisturizer|face cream|hydrating cream
sunscreen|sunblock|spf cream
serum|face serum|skin serum
toner|face toner
lipstick|lip color
lip balm|lip moisturizer
foundation|makeup foundation
concealer|under eye concealer
compact powder|face powder
kajal|kohl|eye pencil
eyeliner|eye liner
mascara|lash mascara
shampoo|hair cleanser
conditioner|hair conditioner
hair oil|hair treatment oil
body lotion|body moisturizer
body wash|shower gel
perfume|fragrance|scent
deodorant|deo|body spray
nail polish|nail paint
makeup remover|makeup cleanser
rice|chawal|bhat
wheat flour|atta|gehun atta
refined flour|maida
gram flour|besan
sugar|cheeni|shakkar
salt|namak|laban
turmeric|haldi|haladi
red chilli powder|lal mirch
cumin|jeera
coriander|dhaniya|dhania
mustard seeds|rai|sarson
lentils|dal|daal
chickpeas|chana
kidney beans|rajma
green gram|moong
black gram|urad
potato|aloo|alu
onion|pyaz|pyaaz|piaja
tomato|tamatar
brinjal|eggplant|baingan|begun
cauliflower|gobhi|phool gobhi
lady finger|bhindi|okra
bottle gourd|lauki|doodhi
milk|doodh
curd|dahi|yogurt
butter|makhan
clarified butter|ghee
cottage cheese|paneer
cooking oil|edible oil
tea|chai
jaggery|gur
flattened rice|poha|chuda
puffed rice|murmura|mudhi|mudi
semolina|suji|rava
dumbbell|hand weight|free weight
barbell|weight bar
treadmill|running machine
yoga mat|exercise mat
resistance band|workout band
gym gloves|weightlifting gloves
cricket bat|bat
cricket ball|leather ball
football|soccer ball
badminton racket|shuttle racket
shuttlecock|birdie
table tennis bat|ping pong paddle
skipping rope|jump rope
gym bag|sports bag|duffle bag
teddy bear|plush toy|soft toy
remote control car|rc car|remote car
building blocks|construction blocks
doll|baby doll|fashion doll
puzzle|jigsaw puzzle
board game|indoor game
chess|chess board|chess set
rubiks cube|magic cube
toy robot|robot toy
action figure|toy figure
educational toy|learning toy
baby rattle|rattle toy
baby diapers|nappies|disposable diapers
baby wipes|wet wipes
baby lotion|infant lotion
baby shampoo|infant shampoo
baby bottle|feeding bottle
baby stroller|pram|pushchair
baby carrier|infant carrier
baby crib|baby cot
pacifier|soother|baby dummy
teether|teething toy
baby monitor|infant monitor
high chair|baby feeding chair
exercise book|stationery notebook|writing notebook
pen|ballpoint pen|ball pen
pencil|writing pencil
eraser|rubber
sharpener|pencil sharpener
calculator|computing machine
marker|sketch pen|permanent marker
highlighter|highlighting pen
stapler|stapling machine
glue|adhesive
drawing book|sketchbook
textbook|course book
dictionary|word book
car charger|vehicle charger
car cover|vehicle cover
bike cover|motorcycle cover
helmet|motorcycle helmet
seat cover|car seat protector
floor mat|car mat
air freshener|car perfume
tyre inflator|air compressor
dash camera|dashcam|car camera
phone holder|mobile holder|car mount
bike gloves|riding gloves
rear view mirror|side mirror
car vacuum|vehicle vacuum cleaner
""".strip().splitlines()


def normalize(value: str) -> str:
    value = unicodedata.normalize("NFKC", value).casefold()
    return " ".join(re.findall(r"[^\W_]+", value, re.UNICODE))


def plural(term: str) -> str:
    if term.endswith("y") and len(term) > 1 and term[-2] not in "aeiou":
        return term[:-1] + "ies"
    return term + ("es" if term.endswith(("s", "sh", "ch", "x")) else "s")


ALIASES = {}
for group in GROUPS:
    terms = [normalize(term) for term in group.split("|")]
    for term in terms:
        for form in (term, plural(term)):
            ALIASES.setdefault(form, set()).update(terms)

ALIASES["notebook"] = {"laptop", "notebook computer", "exercise book", "stationery notebook"}
ALIASES["computer"] = {"desktop", "personal computer", "laptop"}
ALIASES["watch"] = {"smartwatch", "smart watch", "wristwatch"}
ALIASES["ball"] = {"football", "soccer ball", "cricket ball", "basketball"}
ALIASES["basketball"] = {"basket ball"}
ALIASES["shuttle"] = {"shuttlecock", "birdie"}
ALIASES["rubiks cube"] = {"magic cube"}
ALIASES["laptop"].update({"notebook", "computer"})
ALIASES["samsung"] = {"samsung"}


def expand(value: str) -> tuple[str, list[str]]:
    query = normalize(value)[:180]
    if not query:
        return "", []
    words = query.split()
    # Prefer the longest complete phrase, keeping modifiers such as "wireless".
    for size in range(min(4, len(words)), 0, -1):
        for start in range(len(words) - size + 1):
            phrase = " ".join(words[start:start + size])
            matches = ALIASES.get(phrase)
            if not matches and len(phrase) >= 5 and size == 1:
                close = get_close_matches(phrase, ALIASES, n=1, cutoff=0.78)
                matches = ALIASES.get(close[0]) if close else None
            if matches:
                variants = {" ".join(words[:start] + [term] + words[start + size:]) for term in matches}
                return query, sorted(variants - {query})[:24]
    return query, []


def search_conditions(value, product, category):
    from sqlalchemy import func, or_, and_, case, literal

    query, variants = expand(value)
    if not query:
        return None, None

    def normalized(column):
        value = func.lower(column)
        for char in ("-", "_", ".", ",", "/", "'", "(", ")", ":", "  "):
            value = func.replace(value, char, " ")
        return func.trim(value)

    def contains(column, term):
        return column.like("%" + term.replace("%", r"\%").replace("_", r"\_") + "%", escape="\\")

    name, cat, description = map(normalized, (product.name, category.name, product.description))
    # Match complete synonym phrases so "phone" terms do not match accessories by substring.
    padded_name = literal(" ") + name + literal(" ")
    padded_description = literal(" ") + description + literal(" ")
    synonym = or_(*(contains(padded_name, " " + term + " ") for term in variants)) if variants else None
    synonym_description = or_(*(contains(padded_description, " " + term + " ") for term in variants)) if variants else None
    direct = contains(padded_name, " " + query + " ")
    category_match = contains(literal(" ") + cat + literal(" "), " " + query + " ")
    description_match = contains(literal(" ") + description + literal(" "), " " + query + " ")
    conditions = [direct, category_match, description_match]
    # Some handset listings contain only a model name. Require handset evidence
    # in the specifications and category before treating them as smartphones.
    handset = None
    if query in {"mobile", "mobile phone", "smartphone", "phone", "cell phone", "handset", "android phone"}:
        handset = and_(
            contains(cat, "electronics"),
            contains(name, "5g") | contains(name, "4g"),
            contains(description, "camera"),
            contains(description, "battery"),
        )
        conditions.append(handset)
    if synonym is not None:
        conditions.extend([synonym, synonym_description])
    rank = case((name == query, 0), (direct, 1), *([(synonym, 2)] if synonym is not None else []), *([(handset, 2)] if handset is not None else []), (category_match, 3), else_=4)
    accessory_roots = {"mobile", "mobile phone", "smartphone", "phone", "cell phone", "handset", "laptop", "shoes", "sneakers"}
    if query in accessory_roots:
        padded = literal(" ") + name + literal(" ")
        accessories = ("case", "cover", "protector", "charger", "holder", "bag", "sleeve", "stand", "cable")
        return and_(or_(*conditions), *(~contains(padded, " " + word + " ") for word in accessories)), rank
    return or_(*conditions), rank
