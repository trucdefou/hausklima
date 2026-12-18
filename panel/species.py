"""Preloaded plant species for the encyclopedia.

Each species carries its name and care notes in the three UI languages, and its ideal ranges for the Mi Flora
measurements: soil moisture (%), light (lux), conductivity / fertility (uS/cm) and soil temperature (degC), plus
the air around the plant, compared with its room or outdoors: air temperature (degC) and air humidity (%).
The ranges are general guidance for indoor growing; a user can duplicate a species and adjust it.
"""


def _species(slug, scientific_name, name, notes, moisture, light, conductivity, temperature, air_temperature,
             air_humidity):
    ranges = {"moisture": moisture, "light": light, "conductivity": conductivity, "temperature": temperature,
              "air_temperature": air_temperature, "air_humidity": air_humidity}
    return {"id": "builtin_" + slug, "scientific_name": scientific_name, "name": name, "notes": notes,
            **{k: {"min": lo, "max": hi} for k, (lo, hi) in ranges.items()}}


BUILTIN_SPECIES = [
    _species("dypsis_lutescens", "Dypsis lutescens",
             {"es": "Areca", "en": "Areca palm", "de": "Goldfruchtpalme"},
             {"es": "Tierra siempre algo húmeda, nunca encharcada. Luz intensa e indirecta. Sensible a la sal y al "
                    "exceso de abono: las puntas de las hojas se ponen marrones. Abonar poco y solo en primavera y verano.",
              "en": "Keep the soil slightly moist, never waterlogged. Bright, indirect light. Sensitive to salts and "
                    "too much fertiliser, which turn the leaf tips brown. Feed lightly, only in spring and summer.",
              "de": "Erde stets leicht feucht halten, nie nass. Hell, ohne direkte Sonne. Empfindlich gegen Salz und "
                    "zu viel Dünger (braune Blattspitzen). Sparsam düngen, nur im Frühjahr und Sommer."},
             (25, 60), (2500, 30000), (350, 1500), (15, 32), (16, 30), (50, 80)),
    _species("monstera_deliciosa", "Monstera deliciosa",
             {"es": "Costilla de Adán", "en": "Swiss cheese plant", "de": "Fensterblatt"},
             {"es": "Regar cuando los primeros 2–3 cm de tierra estén secos. Luz brillante indirecta; el sol directo "
                    "quema las hojas. Abono mensual en primavera y verano.",
              "en": "Water when the top 2–3 cm of soil are dry. Bright, indirect light; direct sun scorches the "
                    "leaves. Feed monthly in spring and summer.",
              "de": "Gießen, wenn die oberen 2–3 cm Erde trocken sind. Hell, ohne direkte Sonne, die die Blätter "
                    "verbrennt. Im Frühjahr und Sommer monatlich düngen."},
             (20, 60), (2000, 25000), (350, 2000), (15, 32), (16, 30), (50, 80)),
    _species("ficus_lyrata", "Ficus lyrata",
             {"es": "Ficus lira", "en": "Fiddle-leaf fig", "de": "Geigenfeige"},
             {"es": "Riego regular dejando secar la capa superior. Mucha luz, algo de sol suave. No le gustan los "
                    "cambios de sitio ni las corrientes de aire.",
              "en": "Water regularly, letting the top layer dry. Plenty of light, some gentle sun. Dislikes being "
                    "moved and draughts.",
              "de": "Regelmäßig gießen, obere Schicht antrocknen lassen. Viel Licht, etwas milde Sonne. Mag keine "
                    "Standortwechsel und keine Zugluft."},
             (20, 55), (3000, 35000), (350, 2000), (15, 30), (16, 29), (40, 65)),
    _species("ficus_elastica", "Ficus elastica",
             {"es": "Gomero", "en": "Rubber plant", "de": "Gummibaum"},
             {"es": "Dejar secar la mitad superior de la tierra entre riegos. Luz abundante. Limpiar el polvo de las "
                    "hojas de vez en cuando.",
              "en": "Let the top half of the soil dry between waterings. Plenty of light. Wipe the dust off the "
                    "leaves now and then.",
              "de": "Zwischen den Wassergaben die obere Hälfte der Erde abtrocknen lassen. Viel Licht. Blätter ab "
                    "und zu abstauben."},
             (15, 55), (2000, 35000), (350, 2000), (12, 32), (15, 30), (40, 65)),
    _species("epipremnum_aureum", "Epipremnum aureum",
             {"es": "Potos", "en": "Pothos", "de": "Efeutute"},
             {"es": "Muy resistente. Regar cuando la tierra esté seca al tacto. Tolera poca luz, pero crece mejor "
                    "con luz indirecta.",
              "en": "Very hardy. Water when the soil feels dry. Tolerates low light but grows better in indirect "
                    "light.",
              "de": "Sehr robust. Gießen, wenn sich die Erde trocken anfühlt. Verträgt wenig Licht, wächst aber "
                    "bei indirektem Licht besser."},
             (15, 60), (800, 20000), (350, 2000), (12, 32), (15, 30), (40, 70)),
    _species("dracaena_trifasciata", "Dracaena trifasciata",
             {"es": "Sansevieria", "en": "Snake plant", "de": "Bogenhanf"},
             {"es": "Suculenta: regar poco y dejar secar del todo. El exceso de agua pudre las raíces. Aguanta "
                    "poca luz y el sol.",
              "en": "A succulent: water little and let the soil dry out completely. Too much water rots the roots. "
                    "Copes with low light and with sun.",
              "de": "Sukkulente: wenig gießen und ganz austrocknen lassen. Zu viel Wasser lässt die Wurzeln "
                    "faulen. Verträgt wenig Licht und Sonne."},
             (7, 40), (500, 35000), (200, 1500), (10, 35), (13, 32), (30, 60)),
    _species("spathiphyllum_wallisii", "Spathiphyllum wallisii",
             {"es": "Espatifilo", "en": "Peace lily", "de": "Einblatt"},
             {"es": "Le gusta la tierra húmeda; las hojas caídas avisan de que tiene sed. Luz media, sin sol "
                    "directo. Agradece la humedad ambiente.",
              "en": "Likes moist soil; drooping leaves mean it is thirsty. Medium light, no direct sun. Enjoys "
                    "humid air.",
              "de": "Mag feuchte Erde; hängende Blätter zeigen Durst. Halbschattig, keine direkte Sonne. Liebt "
                    "hohe Luftfeuchtigkeit."},
             (30, 65), (800, 15000), (350, 2000), (15, 30), (17, 28), (50, 80)),
    _species("zamioculcas_zamiifolia", "Zamioculcas zamiifolia",
             {"es": "Zamioculca", "en": "ZZ plant", "de": "Glücksfeder"},
             {"es": "Guarda agua en sus rizomas: regar solo con la tierra seca. Aguanta poca luz. Abonar muy poco.",
              "en": "Stores water in its rhizomes: water only when the soil is dry. Copes with low light. Feed "
                    "very little.",
              "de": "Speichert Wasser in den Rhizomen: nur bei trockener Erde gießen. Verträgt wenig Licht. Sehr "
                    "sparsam düngen."},
             (10, 45), (500, 25000), (200, 1500), (12, 32), (15, 30), (30, 60)),
    _species("goeppertia", "Goeppertia (Calathea)",
             {"es": "Calathea", "en": "Calathea", "de": "Korbmarante"},
             {"es": "Tierra húmeda de forma constante, con agua sin cal. Luz suave, nunca sol directo. Necesita "
                    "humedad ambiente alta.",
              "en": "Keep the soil evenly moist, with lime-free water. Soft light, never direct sun. Needs high "
                    "air humidity.",
              "de": "Erde gleichmäßig feucht halten, mit kalkarmem Wasser. Sanftes Licht, nie direkte Sonne. "
                    "Braucht hohe Luftfeuchtigkeit."},
             (35, 70), (800, 12000), (350, 1500), (16, 30), (18, 27), (60, 85)),
    _species("chlorophytum_comosum", "Chlorophytum comosum",
             {"es": "Cinta", "en": "Spider plant", "de": "Grünlilie"},
             {"es": "Fácil de cuidar. Riego moderado, dejando secar la superficie. Luz indirecta abundante.",
              "en": "Easy to care for. Moderate watering, letting the surface dry. Plenty of indirect light.",
              "de": "Pflegeleicht. Mäßig gießen, Oberfläche antrocknen lassen. Viel indirektes Licht."},
             (20, 60), (1500, 25000), (350, 2000), (10, 30), (13, 27), (40, 65)),
    _species("hedera_helix", "Hedera helix",
             {"es": "Hiedra", "en": "English ivy", "de": "Efeu"},
             {"es": "Tierra ligeramente húmeda, sin encharcar. Luz media o intensa sin sol fuerte. Prefiere sitios "
                    "frescos: con calor y aire seco le sale araña roja. Tóxica para mascotas y personas.",
              "en": "Keep the soil slightly moist, never waterlogged. Medium to bright light without harsh sun. "
                    "Prefers cool spots: warm, dry air brings spider mites. Toxic to pets and people.",
              "de": "Erde leicht feucht halten, keine Staunässe. Halbschattig bis hell, ohne pralle Sonne. Mag es "
                    "kühl: Bei warmer, trockener Luft drohen Spinnmilben. Giftig für Haustiere und Menschen."},
             (20, 60), (1000, 20000), (350, 1500), (5, 25), (7, 24), (45, 75)),
    _species("aloe_vera", "Aloe vera",
             {"es": "Aloe vera", "en": "Aloe vera", "de": "Echte Aloe"},
             {"es": "Suculenta: regar a fondo y esperar a que la tierra se seque del todo. Mucha luz y sol. En "
                    "invierno, casi sin riego.",
              "en": "A succulent: water deeply and wait until the soil is completely dry. Plenty of light and sun. "
                    "Hardly any water in winter.",
              "de": "Sukkulente: durchdringend gießen und vollständig austrocknen lassen. Viel Licht und Sonne. "
                    "Im Winter kaum gießen."},
             (7, 40), (5000, 60000), (100, 1000), (10, 35), (12, 30), (20, 50)),
    _species("ocimum_basilicum", "Ocimum basilicum",
             {"es": "Albahaca", "en": "Basil", "de": "Basilikum"},
             {"es": "Tierra húmeda pero bien drenada. Mucho sol y calor. Cortar las flores para que siga dando "
                    "hojas.",
              "en": "Moist but well-drained soil. Plenty of sun and warmth. Pinch off the flowers so it keeps "
                    "producing leaves.",
              "de": "Feuchte, gut durchlässige Erde. Viel Sonne und Wärme. Blüten auskneifen, damit sie weiter "
                    "Blätter bildet."},
             (25, 60), (5000, 60000), (350, 2000), (15, 32), (18, 30), (40, 70)),
    _species("solanum_lycopersicum", "Solanum lycopersicum",
             {"es": "Tomatera", "en": "Tomato", "de": "Tomate"},
             {"es": "Riego regular y abundante, sin mojar las hojas. Pleno sol. Abonar a menudo cuando da fruto.",
              "en": "Regular, generous watering without wetting the leaves. Full sun. Feed often while it fruits.",
              "de": "Regelmäßig und reichlich gießen, ohne die Blätter zu benetzen. Volle Sonne. Während der "
                    "Fruchtbildung oft düngen."},
             (25, 60), (10000, 80000), (500, 2500), (12, 32), (16, 30), (50, 75)),
    # Outdoors all year: a rose bears the winter frost, so its air range starts well below zero
    _species("rosa", "Rosa",
             {"es": "Rosal", "en": "Rose", "de": "Rose"},
             {"es": "Pleno sol, al menos 6 horas al día. Regar a fondo cuando se seque la superficie, sin mojar las "
                    "hojas. Abonar de primavera a finales del verano. En invierno descansa: aguanta las heladas, "
                    "pero en maceta hay que proteger las raíces del frío.",
              "en": "Full sun, at least 6 hours a day. Water deeply when the surface dries, without wetting the "
                    "leaves. Feed from spring to late summer. It rests in winter: it bears frost, but in a pot the "
                    "roots need shelter from the cold.",
              "de": "Volle Sonne, mindestens 6 Stunden am Tag. Gründlich gießen, wenn die Oberfläche trocken ist, "
                    "ohne die Blätter zu benetzen. Vom Frühjahr bis Spätsommer düngen. Im Winter ruht sie: Sie "
                    "verträgt Frost, im Topf brauchen die Wurzeln aber Schutz vor Kälte."},
             (15, 60), (4000, 80000), (350, 2000), (5, 32), (-15, 30), (30, 80)),
]
