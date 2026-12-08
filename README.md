# Thermometers Card for Home Assistant

A dashboard card that shows up to five temperature sensors as thermometers.
Each one is coloured by its temperature (purple and blue when cold, green when
comfortable, orange and red when hot), shows the last 24 hours' range next to
the tube, and has a detail tile below.

![Thermometers card](docs/card.png)

*(Screenshot with made-up demo values.)*

This repository is a small Home Assistant integration whose only job is to
serve the card and register it as a dashboard resource itself, so nothing has
to be added by hand. It works with any temperature sensor.

## Install

1. Copy `custom_components/thermometers_card` into your Home Assistant
   `config/custom_components/` folder (or add this repository to HACS as a
   custom repository) and restart Home Assistant.
2. *Settings → Devices & services → Add integration → Thermometers Card*.
   There is nothing to configure. Alternatively add this line to
   `configuration.yaml` and restart:

   ```yaml
   thermometers_card:
   ```

3. Reload the browser page, then add the card as a *Manual* card with a
   configuration like the one below.

## Card configuration

```yaml
type: custom:thermometers-card
title: Temperatures         # optional
scale: 1.1                  # optional, size of text and graphics
details: true               # optional, false shows only the thermometers
min_width: 360              # optional, pixels; narrower than this the card scrolls sideways
max_width: 800              # optional, pixels or e.g. "60%"; the card stops growing and is centred
language: en                # optional: en or pl; default is Home Assistant's language
min: -20                    # optional scale for all thermometers
max: 40                     #   (default: fitted to the current and 24 h values)
sensors:                    # one to five
  - sensor.living_room_temperature        # just the entity, or:
  - entity: sensor.outdoor_temperature
    name: Outside           # optional, default: the entity's name
    humidity: sensor.outdoor_humidity     # optional, shown under the value
    min: -20                # optional scale of this thermometer only
    max: 40
    warn_low: 0             # optional limits; outside them the card shows a warning
    warn_high: 30
    color: "#03a9f4"        # optional fixed colour instead of the temperature colour
```

`custom:thermometers-card-light` is the same card without the detail tiles.

All thermometers share one scale so they can be compared at a glance; give a
sensor its own `min` / `max` when it lives in a different range (a hot-water
tank, a freezer). Click a thermometer to open the entity's dialog.

## What is shown

* **Thermometer**: current value (with humidity if configured), the liquid
  column on the scale, a thin bar beside the tube for the minimum–maximum of
  the last 24 hours, dashed lines for the warning limits, and the change over
  the last hour under the name.
* **Warning chip** in the header when a sensor is outside its limits (or
  "All within limits" when limits are set and nothing is wrong).
* **Detail tile** per sensor: now, 24 h minimum and maximum with their times,
  24 h average (time-weighted), change in 1 h, humidity, limits and the time
  of the last change.

The 24 h figures come from Home Assistant's history (the recorder) and are
refreshed every five minutes; sensors excluded from the recorder simply show
fewer figures.

Texts are in English or Polish and follow Home Assistant's language.

## License

GPL-3.0. See [LICENSE](LICENSE).
