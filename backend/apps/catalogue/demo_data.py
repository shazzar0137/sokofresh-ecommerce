"""Demo catalogue for development and staging (seed_demo_catalogue).

Categories come from the owner's register (docs/business-requirements/
PRODUCT_CATEGORIES.md) and are real. Products, origins and meal kits follow
the design reference. **Every price, stock number, fee and origin below is a
sample** chosen for development: none is real business information. Demo
rows are marked ``is_demo`` and say so in their description.
"""

DEMO_NOTE = (
    "Demo product for development and testing. The price, stock and origin are "
    "samples, not real SokoFresh information."
)

# (order, slug, English, Swahili) — the register's "Live at launch" categories.
CATEGORIES = [
    (1, "mboga", "Vegetables", "Mboga"),
    (2, "matunda", "Fruit", "Matunda"),
    (3, "unga", "Flour and grains", "Unga"),
    (4, "maziwa-mayai", "Milk and eggs", "Maziwa & Mayai"),
    (5, "nyama-samaki", "Meat and fish", "Nyama & Samaki"),
    (6, "vinywaji", "Beverages", "Vinywaji"),
]

# slug, English, Swahili, category, origin (design), unit, sample price, sample
# was-price, sample stock, tile tone
PRODUCTS = [
    (
        "sukuma-wiki",
        "Sukuma wiki bunch",
        "Sukuma wiki",
        "mboga",
        "Kinangop",
        "bunch",
        30,
        50,
        40,
        "green",
    ),
    ("tomatoes-1kg", "Tomatoes 1kg", "Nyanya", "mboga", "Kirinyaga", "1kg", 120, 150, 25, "rose"),
    (
        "red-onions-1kg",
        "Red onions 1kg",
        "Vitunguu",
        "mboga",
        "Nyandarua",
        "1kg",
        140,
        None,
        30,
        "lilac",
    ),
    ("cabbage", "Cabbage head", "Kabeji", "mboga", "Limuru", "head", 60, None, 9, "lime"),
    (
        "mangoes-4",
        "Mangoes, 4 pieces",
        "Maembe",
        "matunda",
        "Kitui",
        "4 pieces",
        200,
        240,
        18,
        "mango",
    ),
    (
        "hass-avocados-4",
        "Hass avocados, 4",
        "Parachichi",
        "matunda",
        "Murang'a",
        "4 pieces",
        160,
        None,
        6,
        "avocado",
    ),
    (
        "ripe-bananas",
        "Ripe bananas",
        "Ndizi",
        "matunda",
        "Kisii",
        "bunch of 6",
        90,
        None,
        0,
        "lemon",
    ),
    (
        "maize-flour-2kg",
        "Maize flour 2kg",
        "Unga wa ugali",
        "unga",
        "Eldoret",
        "2kg",
        190,
        None,
        50,
        "maize",
    ),
    ("pishori-rice-2kg", "Pishori rice 2kg", "Mchele", "unga", "Mwea", "2kg", 420, 480, 20, "rice"),
    (
        "wheat-flour-2kg",
        "Wheat flour 2kg",
        "Unga wa chapati",
        "unga",
        "Narok",
        "2kg",
        210,
        None,
        35,
        "wheat",
    ),
    (
        "fresh-milk-1l",
        "Fresh milk 1L",
        "Maziwa",
        "maziwa-mayai",
        "Nyahururu",
        "1 litre",
        70,
        None,
        60,
        "sky",
    ),
    (
        "eggs-tray-30",
        "Eggs, tray of 30",
        "Mayai",
        "maziwa-mayai",
        "Thika",
        "tray of 30",
        480,
        520,
        8,
        "shell",
    ),
    (
        "tilapia-1kg",
        "Tilapia 1kg",
        "Samaki",
        "nyama-samaki",
        "Lake Victoria",
        "1kg",
        650,
        None,
        12,
        "lake",
    ),
    (
        "kienyeji-chicken",
        "Kienyeji chicken",
        "Kuku",
        "nyama-samaki",
        "Machakos",
        "whole bird",
        1250,
        1400,
        5,
        "peach",
    ),
    (
        "kenya-tea-250g",
        "Kenya tea 250g",
        "Majani ya chai",
        "vinywaji",
        "Kericho",
        "250g",
        140,
        None,
        40,
        "mint",
    ),
]

# Meal kits named in the design; items and kit prices are samples.
MEAL_KITS = [
    (
        "ugali-na-sukuma",
        "Ugali na sukuma",
        "Ugali na sukuma",
        360,
        "green",
        [("maize-flour-2kg", 1), ("sukuma-wiki", 3), ("tomatoes-1kg", 1)],
    ),
    (
        "pilau-night",
        "Pilau night",
        "Usiku wa pilau",
        700,
        "rice",
        [("pishori-rice-2kg", 1), ("red-onions-1kg", 1), ("tomatoes-1kg", 1), ("cabbage", 1)],
    ),
    (
        "chapati-na-chai",
        "Chapati na chai",
        "Chapati na chai",
        414,
        "wheat",
        [("wheat-flour-2kg", 1), ("kenya-tea-250g", 1), ("fresh-milk-1l", 2)],
    ),
]

# slug, name, county, coverage, mode, sample fee, ETA min, ETA max
# Modes follow D-033's fast satellite towns (Ruaka, Mlolongo); fast or slots is
# set per zone by staff (D-062, Phase 4 integration review ARC-4).
ZONES = [
    ("kilimani", "Kilimani", "nairobi", "Kilimani, Kileleshwa, Lavington", "fast", 150, 45, 75),
    (
        "westlands",
        "Westlands",
        "nairobi",
        "Westlands, Parklands, Spring Valley",
        "fast",
        150,
        45,
        90,
    ),
    ("ruaka", "Ruaka", "kiambu", "Ruaka, Banana, Ndenderu", "fast", 250, 60, 120),
    (
        "kitengela",
        "Kitengela",
        "kajiado",
        "Kitengela town and surroundings",
        "slots",
        300,
        None,
        None,
    ),
    ("syokimau", "Syokimau", "machakos", "Syokimau, Mlolongo", "fast", 300, 60, 120),
]

# Used only with --with-store-settings, and only where the setting is still empty.
STORE_SETTINGS = {
    "free_delivery_threshold_kes": 1500,  # shown in the design; owner to confirm
    "low_stock_threshold": 10,
    # Not set any more (FB-3); kept so --remove can clear it from older seeds.
    "announcement_text": "Demo data: prices and stock are samples.",
}

# Phase 6 (Q-6): demo delivery for slot zones and a demo dispatch point.
# Slots for the next 7 days in every demo slot zone, Nairobi time.
SLOT_TIMES = [(9, 12), (14, 17)]  # start hour, end hour
SLOT_CUTOFF_HOURS = 2  # orders close this long before the start
SLOT_CAPACITY = 10
SLOT_DAYS = 7
# Nairobi CBD (sample; the owner sets the real dispatch point in store settings).
DISPATCH_POINT = ("-1.286389", "36.817223")
