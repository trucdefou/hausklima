"""Texts and format of the exported CSV files."""
import csv
import io

from flask import Response

# Texts of the exported CSVs: file name, headers and fixed values, per language.
CSV_FILES = {
    "temperatures": {"es": "temperaturas", "en": "temperatures", "de": "temperaturen"},
    "windows": {"es": "ventanas", "en": "windows", "de": "fenster"},
    "thermostats": {"es": "termostatos", "en": "thermostats", "de": "thermostate"},
    "consumption": {"es": "consumo", "en": "consumption", "de": "verbrauch"},
    "meters": {"es": "medidores", "en": "meters", "de": "zaehler"},
    "meter_readings": {"es": "lecturas_medidor", "en": "meter_readings", "de": "zaehlerstaende"},
    "periods": {"es": "periodos", "en": "periods", "de": "zeitraeume"},
    "period_closings": {"es": "cierres_periodo", "en": "period_closings", "de": "periodenabschluesse"},
    "sensor_outages": {"es": "cortes_sensor", "en": "sensor_outages", "de": "sensorausfaelle"},
    "period_bills": {"es": "facturas_periodo", "en": "period_bills", "de": "abrechnungen"},
    "plants": {"es": "plantas", "en": "plants", "de": "pflanzen"},
    "plant_species": {"es": "especies_plantas", "en": "plant_species", "de": "pflanzenarten"},
    "plant_list": {"es": "lista_plantas", "en": "plant_list", "de": "pflanzenliste"},
    "change_log": {"es": "registro_cambios", "en": "change_log", "de": "aenderungsprotokoll"},
    "plant_assignments": {"es": "asignaciones_sensores_plantas", "en": "plant_assignments", "de": "pflanzensensor_zuordnungen"},
    "power": {"es": "electricidad", "en": "electricity", "de": "strom"},
    "tariffs": {"es": "tarifas_electricas", "en": "electricity_tariffs", "de": "stromtarife"},
    "all": {"es": "hausklima_todos_los_datos", "en": "hausklima_all_data", "de": "hausklima_alle_daten"},
}
CSV_COLUMNS = {
    "timestamp": {"es": "Fecha y hora", "en": "Date and time", "de": "Datum und Uhrzeit"},
    "room": {"es": "Habitación", "en": "Room", "de": "Raum"},
    "sensor": {"es": "Sensor", "en": "Sensor", "de": "Sensor"},
    "temperature": {"es": "Temperatura (°C)", "en": "Temperature (°C)", "de": "Temperatur (°C)"},
    "humidity": {"es": "Humedad (%)", "en": "Humidity (%)", "de": "Luftfeuchtigkeit (%)"},
    "battery": {"es": "Batería (%)", "en": "Battery (%)", "de": "Batterie (%)"},
    "linkquality": {"es": "Calidad de enlace", "en": "Link quality", "de": "Verbindungsqualität"},
    "last_reading": {"es": "Última lectura del sensor", "en": "Last sensor reading", "de": "Letzte Sensormessung"},
    "start_at": {"es": "Apertura", "en": "Opened", "de": "Geöffnet"},
    "end_at": {"es": "Cierre", "en": "Closed", "de": "Geschlossen"},
    "note": {"es": "Nota", "en": "Note", "de": "Notiz"},
    "id": {"es": "ID", "en": "ID", "de": "ID"},
    "level": {"es": "Nivel", "en": "Level", "de": "Stufe"},
    "since": {"es": "Desde", "en": "From", "de": "Von"},
    "until": {"es": "Hasta", "en": "To", "de": "Bis"},
    "meter": {"es": "Medidor", "en": "Meter", "de": "Zähler"},
    "unit": {"es": "Unidad", "en": "Unit", "de": "Einheit"},
    "period": {"es": "Período", "en": "Period", "de": "Zeitraum"},
    "days": {"es": "Días", "en": "Days", "de": "Tage"},
    "reading": {"es": "Lectura", "en": "Reading", "de": "Zählerstand"},
    "consumption": {"es": "Consumo", "en": "Consumption", "de": "Verbrauch"},
    "consumption_per_day": {"es": "Consumo por día", "en": "Consumption per day", "de": "Verbrauch pro Tag"},
    "cumulative": {"es": "Acumulado", "en": "Cumulative", "de": "Kumuliert"},
    "reset": {"es": "Medidor reiniciado", "en": "Meter reset", "de": "Zähler zurückgesetzt"},
    "kind": {"es": "Tipo", "en": "Type", "de": "Art"},
    "name": {"es": "Nombre", "en": "Name", "de": "Name"},
    "value": {"es": "Valor", "en": "Value", "de": "Wert"},
    "kwh_home": {"es": "kWh vivienda", "en": "kWh home", "de": "kWh Wohnung"},
    "units_home": {"es": "Unidades vivienda", "en": "Units home", "de": "Einheiten Wohnung"},
    "kwh_building": {"es": "kWh edificio", "en": "kWh building", "de": "kWh Gebäude"},
    "units_building": {"es": "Unidades edificio", "en": "Units building", "de": "Einheiten Gebäude"},
    "price_kwh": {"es": "Precio (€/kWh)", "en": "Price (€/kWh)", "de": "Preis (€/kWh)"},
    "paid": {"es": "Pagado (€)", "en": "Paid (€)", "de": "Bezahlt (€)"},
    "plug": {"es": "ID del punto de medición", "en": "Metering point ID", "de": "Messpunkt-ID"},
    "monthly_fee": {"es": "Cuota fija (€/mes)", "en": "Fixed fee (€/month)", "de": "Grundpreis (€/Monat)"},
    "valid_from": {"es": "Válido desde", "en": "Valid from", "de": "Gültig ab"},
    "plug_name": {"es": "Punto de medición", "en": "Metering point", "de": "Messpunkt"},
    "power": {"es": "Potencia media (W)", "en": "Mean power (W)", "de": "Mittlere Leistung (W)"},
    "power_max": {"es": "Potencia máxima (W)", "en": "Peak power (W)", "de": "Spitzenleistung (W)"},
    "voltage": {"es": "Voltaje (V)", "en": "Voltage (V)", "de": "Spannung (V)"},
    "current": {"es": "Corriente (A)", "en": "Current (A)", "de": "Strom (A)"},
    "energy_today": {"es": "Consumo del día (kWh)", "en": "Energy today (kWh)", "de": "Verbrauch heute (kWh)"},
    "state": {"es": "Estado", "en": "State", "de": "Zustand"},
    "plant": {"es": "Planta", "en": "Plant", "de": "Pflanze"},
    "username": {"es": "Usuario", "en": "User", "de": "Benutzer"},
    "entity": {"es": "Elemento", "en": "Item", "de": "Element"},
    "action": {"es": "Acción", "en": "Action", "de": "Aktion"},
    "old_value": {"es": "Antes", "en": "Before", "de": "Vorher"},
    "new_value": {"es": "Después", "en": "After", "de": "Nachher"},
    "sensor_since": {"es": "Sensor desde", "en": "Sensor since", "de": "Sensor seit"},
    "moisture": {"es": "Humedad del suelo (%)", "en": "Soil moisture (%)", "de": "Bodenfeuchtigkeit (%)"},
    "light": {"es": "Luz (lux)", "en": "Light (lux)", "de": "Licht (Lux)"},
    "conductivity": {"es": "Fertilidad (µS/cm)", "en": "Fertility (µS/cm)", "de": "Düngung (µS/cm)"},
    "rssi": {"es": "Señal Bluetooth (dBm)", "en": "Bluetooth signal (dBm)", "de": "Bluetooth-Signal (dBm)"},
    "scientific_name": {"es": "Nombre científico", "en": "Scientific name", "de": "Wissenschaftlicher Name"},
    "notes": {"es": "Cuidados", "en": "Care", "de": "Pflege"},
    "moisture_min": {"es": "Humedad mín. (%)", "en": "Moisture min. (%)", "de": "Feuchtigkeit min. (%)"},
    "moisture_max": {"es": "Humedad máx. (%)", "en": "Moisture max. (%)", "de": "Feuchtigkeit max. (%)"},
    "light_min": {"es": "Luz mín. (lux)", "en": "Light min. (lux)", "de": "Licht min. (Lux)"},
    "light_max": {"es": "Luz máx. (lux)", "en": "Light max. (lux)", "de": "Licht max. (Lux)"},
    "conductivity_min": {"es": "Fertilidad mín. (µS/cm)", "en": "Fertility min. (µS/cm)", "de": "Düngung min. (µS/cm)"},
    "conductivity_max": {"es": "Fertilidad máx. (µS/cm)", "en": "Fertility max. (µS/cm)", "de": "Düngung max. (µS/cm)"},
    "temperature_min": {"es": "Temp. mín. (°C)", "en": "Temp. min. (°C)", "de": "Temp. min. (°C)"},
    "temperature_max": {"es": "Temp. máx. (°C)", "en": "Temp. max. (°C)", "de": "Temp. max. (°C)"},
}
CSV_VALUES = {
    "reading": {"es": "Lectura", "en": "Reading", "de": "Ablesung"},
    "closing": {"es": "Cierre de período", "en": "Period close", "de": "Periodenabschluss"},
    "period_start": {"es": "Inicio de período", "en": "Period start", "de": "Periodenbeginn"},
    "entry": {"es": "Lectura de entrada", "en": "Move-in reading", "de": "Einzugsablesung"},
    "move_in": {"es": "Mudanza", "en": "Move-in", "de": "Einzug"},
    "yes": {"es": "sí", "en": "yes", "de": "ja"},
    "no": {"es": "no", "en": "no", "de": "nein"},
}


def csv_value(key, lang):
    return CSV_VALUES.get(key, {}).get(lang, key)


def csv_text(columns, rows, lang):
    buf = io.StringIO()
    buf.write("﻿")  # BOM: makes Excel open accents and umlauts correctly
    w = csv.writer(buf)
    w.writerow([CSV_COLUMNS.get(c, {}).get(lang, c) for c in columns])
    w.writerows([[f.get(c, "") for c in columns] for f in rows])
    return buf.getvalue()


def csv_response(file, columns, rows, lang):
    return Response(csv_text(columns, rows, lang), mimetype="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{CSV_FILES[file][lang]}.csv"'})
