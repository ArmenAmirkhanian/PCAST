export const HYDRATION_MODEL_EQUATIONS: Record<string, string> = {
  'bentz': `
$$\\alpha_2 = \\frac{p\\left\\{\\exp[R(1-p)t]-1\\right\\}}{\\exp[R(1-p)t]-p}$$

$$p = \\dfrac{\\rho_{\\mathrm{cem}}(w/c)}{f_{\\mathrm{exp}}+\\rho_{\\mathrm{cem}}\\,CS}$$

$$R = \\dfrac{m(f_{\\mathrm{exp}}+\\rho_{\\mathrm{cem}}\\,CS)}{\\left[1+\\rho_{\\mathrm{cem}}(w/c)\\right]^{2}}$$
`.trim(),

  'schindler-folliard': `
$$\\alpha = \\alpha_u \\cdot \\exp\\!\\left(-\\left[\\frac{\\tau}{t_e}\\right]^{\\!\\beta}\\right)$$

$$\\tau = 66.78\\,p_{C_3\\!A}^{-0.154}\\,p_{C_3\\!S}^{-0.401}\\,\\mathrm{Blaine}^{-0.804}\\,p_{SO_3}^{-0.758}\\cdot\\exp(2.187\\,p_{\\mathrm{SLAG}}+9.5\\,p_{\\mathrm{FA}}\\,p_{\\mathrm{FA\\text{-}CaO}})$$

$$\\beta = 181.4\\,p_{C_3\\!A}^{0.146}\\,p_{C_3\\!S}^{0.227}\\,\\mathrm{Blaine}^{-0.535}\\,p_{SO_3}^{0.558}\\cdot\\exp(-0.647\\,p_{\\mathrm{SLAG}})$$

$$\\alpha_u = \\frac{1.031\\,(w/c)}{0.194+w/c}+0.50\\,p_{\\mathrm{FA}}+0.30\\,p_{\\mathrm{SLAG}}\\leq 1.0$$
`.trim(),

};

export const EXPLANATIONS: Record<string, string> = {
  haversineApprox: `
This lookup begins with a target latitude and longitude from the input table and searches for nearby weather stations using a spatial RTree index. It first defines a series of expanding rectangular search windows centered on the input point, starting with a tight bounding box and progressively enlarging it until at least three stations are guaranteed to fall inside. For the selected window, stations whose RTree bounding boxes overlap the search rectangle are retrieved. A fast preliminary sorting is then performed using a simple squared degree-distance measure, $(\\Delta \\text{lat})^2 + (\\Delta \\text{lon})^2$, to keep only the closest candidate stations while avoiding expensive trigonometric calculations on the full dataset.

From these candidates, the query computes the true great-circle distance using the Haversine approximation. The distance is calculated as

$$d = 2R \\cdot \\arcsin\\left(\\sqrt{ \\sin^2\\left(\\Delta\\varphi/2\\right) + \\cos\\left(\\varphi_1\\right)\\cos\\left(\\varphi_2\\right)\\sin^2\\left(\\Delta\\lambda/2\\right) }\\right)$$,

where $R$ = 6371 km is the Earth’s radius, $\\varphi_1$ is the input latitude in radians, $\\varphi_2$ is the station latitude in radians, and $\\Delta\\varphi$ and $\\Delta\\lambda$ are the latitude and longitude differences in radians. The stations are then sorted by this computed distance, and the nearest three weather stations are returned.

The normals are not taken from any single station, nor from the city or airport used to place the project. Each hourly value at the project coordinates is the inverse-distance-weighted (Shepard) mean of the three stations,

$$v_{\\text{site}} = \\frac{\\sum_i w_i\\,v_i}{\\sum_i w_i}, \\qquad w_i = \\frac{1}{d_i^{\\,2}},$$

so a station twice as far away carries one quarter of the weight. Each hour and variable (air temperature, cloud cover, wind speed) is blended over the stations that report a value for it. A station within 0.1 km of the site is used directly. No elevation (lapse-rate) correction is applied, so where the stations and the site differ markedly in elevation the blended temperatures should be read with that in mind.
`.trim(),

  climateNormalsExplanation: `
NOAA’s 30-year climate normals are statistically derived expected values calculated from 30 consecutive years of quality-controlled meteorological observations at a specific station. They are computed separately for individual hours, calendar days, months, and annual totals, and therefore represent the long-term central tendency of environmental conditions at a precise location and time of year. The dataset used in this tool is the 30-year hourly climate normals with a time horizon of 1991-2020.

Although often described casually as “averages,” climate normals are more rigorously defined as climatological expectations, derived from observed measurements and corrected for known biases such as station relocation, instrumentation changes, and time-of-observation effects. They do not represent a single historical hour or year, nor are they modeled projections of future climate. Instead, they provide a statistically stable baseline describing the typical environmental forcing conditions over a standardized 30-year reference period (currently 1991–2020).

For civil engineering applications, climate normals function analogously to representative design loads. They provide long-term boundary conditions that smooth interannual variability while preserving the seasonal structure of the climate system. Because they are station-specific and updated periodically, they reflect contemporary climatological conditions rather than historical extremes or future projections. In this way, NOAA climate normals serve as a foundational reference dataset for this tool.
`.trim(),

  liveForecastExplanation: `
The live forecast option replaces the 30-year climate normals with NOAA's operational gridded forecast, published by the National Weather Service through the National Digital Forecast Database (NDFD). Rather than a station record, the NDFD is a continuous analysis field: forecaster-edited grids covering the United States at roughly 2.5 km resolution, from which the values at the project coordinates are read directly. The tool retrieves air temperature, wind speed, and sky cover for the 72 hours beginning at the specified construction start time, and converts them to the same units the thermal model consumes ($^{\\circ}\\mathrm{C}$, m/s, and percent cloud cover).

The distinction from climate normals is fundamental and affects how the results should be read. A climate normal is a statistical expectation: the temperature that *typically* occurs at that hour and place, carrying no information about the specific day being analyzed. A forecast is a single deterministic realization: the temperature the atmosphere is currently predicted to produce on that specific day. Normals therefore describe a representative design condition, while the forecast describes an operational one. A slab analyzed against normals answers "is this detail generally sound here in August?"; the same slab analyzed against the forecast answers "should we place this Thursday morning?"

Because forecast skill decays rapidly at hourly resolution, the option is restricted to a construction start date of today or tomorrow. Beyond roughly three days, the hour-by-hour structure that drives thermal gradient development — the timing of the diurnal peak, the overnight minimum, the passage of cloud cover — is no longer resolved with useful confidence, and the climatological expectation becomes the better estimator. The forecast horizon and the tool's 72-hour analysis window are matched deliberately so that every modeled hour is covered by issued forecast data.

Two consequences follow for interpretation. First, forecast-driven results are perishable: NOAA reissues the grids roughly hourly, so an analysis run against a forecast is valid only for the issuance time recorded with it, and should be re-run if conditions are revised. Second, when the construction start time has already passed at the moment of the lookup, the leading hours are not available from the forecast and are held at the earliest issued value; those hours are flagged in the hourly table and should be treated as an approximation rather than a prediction.
`.trim()
} as const;

export type ExplanationKey = keyof typeof EXPLANATIONS;

/**
 * Theory narratives for the analysis sections of the PDF report.
 * Each entry is LaTeX-bearing source rendered by `renderMath` server-side.
 * Keep every `$$…$$` block on a single line and separate paragraphs with a
 * blank line (renderMath wraps each blank-line-delimited block in a <p>).
 */
export const ANALYSIS_NARRATIVES: Record<string, string> = {
  maturityTheory: `
The concrete maturity analysis predicts how quickly the in-place concrete gains strength under the project's specific cement system and curing temperature. It uses an exponential (Schindler–Folliard) hydration model whose shape parameters are regressed from the water-to-cementitious ratio ($w/cm$) for the selected cement type and supplementary cementitious material.

Because hydration is a thermally activated reaction, clock time is first converted to an Arrhenius equivalent age $t_e$ referenced to $T_r = 23\\,^{\\circ}\\mathrm{C}$. Summed hour by hour, the equivalent age is

$$t_e = \\sum \\exp\\!\\left[-\\frac{E_a}{R}\\left(\\frac{1}{T_c+273}-\\frac{1}{T_r+273}\\right)\\right]\\Delta t$$

where $E_a$ is the activation energy (J/mol), $R = 8.314\\,\\mathrm{J/mol\\cdot K}$ is the gas constant, $T_c$ is the curing temperature (taken from the concrete temperature at placement on the Project Information tab, in $^{\\circ}\\mathrm{C}$), and $\\Delta t = 1\\,\\mathrm{h}$.

The degree of hydration $\\alpha$ then follows the exponential maturity function

$$\\alpha(t_e) = \\alpha_u\\,\\exp\\!\\left[-\\left(\\frac{\\tau}{t_e}\\right)^{\\beta}\\right]$$

in which the ultimate degree of hydration $\\alpha_u$, the time parameter $\\tau$ (h) and the shape parameter $\\beta$ are all evaluated from $w/cm$ using cement-system-specific regression coefficients.

The rate of heat of hydration released per gram of cement is

$$q = H_u\\,C_c\\left(\\frac{\\tau}{t_e}\\right)^{\\beta}\\frac{\\beta}{t_e}\\,\\alpha\\,\\exp\\!\\left[\\frac{E_a}{R}\\left(\\frac{1}{T_r+273}-\\frac{1}{T_c+273}\\right)\\right]$$

where $H_u$ is the ultimate heat of hydration (J/g) and $C_c$ the cement-content factor. This heat is the internal source that drives the thermal-gradient analysis.

Early-age tensile strength is estimated from a fracture-mechanics critical stress-intensity ($K_{IC}$) correlation. $K_{IC}$ is an empirical function of $w/cm$ and age; the strength is recovered by inverting the single-edge-notch geometry,

$$f_t = \\frac{K_{IC}}{\\sqrt{\\pi a}\\;F(\\rho)}\\times 145.0$$

where $a$ is the effective notch depth (a fixed fraction of the slab/saw-cut depth), $F(\\rho)$ is a dimensionless geometry factor, and 145.0 converts MPa to psi. Strength is reported as zero until the concrete reaches its set time.
`.trim(),

  thermalGradientTheory: `
The thermal-gradient analysis computes the temperature profile through the slab depth for each of the first 72 hours after placement using the illitherm one-dimensional finite-element heat-transfer model. The slab is discretized through its thickness and the transient heat-conduction equation is integrated forward in time,

$$\\rho c_p\\,\\frac{\\partial T}{\\partial t} = \\frac{\\partial}{\\partial z}\\!\\left(k\\,\\frac{\\partial T}{\\partial z}\\right) + Q_h$$

where $\\rho$ is the density, $c_p$ the heat capacity, $k$ the thermal conductivity, $z$ the depth below the surface, and $Q_h$ the internal heat generated by cement hydration.

The hydration heat source reuses the kinetics of the maturity model, $Q_h = H_u\\,c_c\\,\\dot{\\alpha}$, where $\\dot{\\alpha}$ is the rate of hydration and $c_c$ the cement content. The hydration shape parameters ($\\alpha_u$, $\\tau$, $\\beta$, $E_a$) are taken from the Schindler–Folliard model on the Materials tab when it has been run, otherwise from literature defaults for Type I/II cement.

The exposed surface is governed by an energy balance combining absorbed short-wave solar radiation $(1-a)\\,q_{\\mathrm{sol}}$, convective exchange with the air $-h\\,(T_s-T_{\\mathrm{air}})$ with a wind-dependent film coefficient $h = 0.1\\,v^2$, and long-wave radiative exchange $-\\sigma\\varepsilon\\left[(T_s+273)^4-(T_{\\mathrm{air}}+273)^4\\right]$. Air temperature, wind speed and cloud cover are the 72-hour climate normals inverse-distance weighted to the project site from the three nearest weather stations, or the live NWS forecast at the site where selected (Environment tab); the incident solar flux is estimated from the hour of day and the cloud fraction.

The figure below plots the computed temperature against depth, with the slab surface at the top, for a representative set of hours. From each hourly profile the model extracts the through-thickness mean temperature and the top-to-bottom gradient; the change in these two quantities relative to the stress-free set-time state is what loads the early-age stress analysis.
`.trim(),

  stressCreepTheory: `
The stress analysis evaluates whether early-age thermal movements generate enough tension to crack the slab before the saw-cut joint is made, and when the saw-cut joint itself starts to work. The slab panel is modeled as a plate strip resting on a Winkler (spring) foundation with a transverse joint at each end.

The flexural response is governed by the radius of relative stiffness

$$\\ell = \\left[\\frac{E\\,h^3}{12\\,(1-\\nu^2)\\,k}\\right]^{1/4}$$

where $E$ is the age-dependent elastic modulus, $h$ the slab thickness, $\\nu$ Poisson's ratio and $k$ the modulus of subgrade reaction. The modulus develops with hydration as $E(t) = E_{\\mathrm{mature}}\\,\\alpha(t)/\\alpha_u$, which links the stress model directly to the maturity result.

Two thermal actions are applied each hour, both measured relative to the stress-free state at final set (ASTM C403), entered on the Stress tab or defaulted from the cement system and concrete placement temperature: the uniform temperature change $\\Delta T_c$ (through-thickness mean) and the gradient $\\Delta T_g$ (top minus bottom). Stresses are tension-positive and are evaluated for the slab interior, where the transverse direction is restrained as well, so the fully-restrained values are

$$\\sigma_{0,c} = -\\frac{E\\,\\alpha\\,\\Delta T_c}{1-\\nu}, \\qquad \\sigma_{0,g} = \\mp\\frac{E\\,\\alpha\\,\\Delta T_g}{2\\,(1-\\nu)}$$

with the upper sign at the top fiber: cooling puts the slab in tension, a top surface warmer than the bottom puts the top in compression and the bottom in tension, and a cooler top (night-time) puts the top in tension. The more tensile of the two extreme fibers is tracked as the cracking demand.

How much of these fully-restrained values actually develops depends on the restraint regime, expressed as two restraint fractions. For a panel of length $L$ with free ends, base friction builds up the share $1-1/\\cosh(\\beta L/2)$ of the axial value, with $\\beta=\\sqrt{k_h/(h\\,E')}$ and $E'=E/(1-\\nu^2)$, and the foundation restrains the share $C$ of the curling value, $C$ being Bradbury's finite-length factor (near zero for a short panel, one for a long panel). The friction stiffness $k_h$ is obtained from the friction coefficient $\\mu$ entered on the Stress tab as $k_h=\\mu\\,\\gamma_c\\,h/\\delta$, the peak friction stress under the slab's own weight ($\\gamma_c$ = 150 pcf) mobilized at a slip $\\delta$ = 0.02 in.

The joint does not exist until the slab is saw-cut. Before the saw-cut time the panel is continuous and is modeled as an infinite slab: there is no free edge to relieve curling and no joint to release axial force, so both restraint fractions are one and $K_I=0$. This fully-restrained demand does not depend on slab thickness, joint spacing, subgrade support or the friction coefficient; it is an upper bound, so the predicted crack time is on the early side. The saw-cut hour is derived from the placement time (Project Info) and the expected saw-cutting time (Slab Layout).

That infinite-slab idealization only holds while the section is intact. Each hour the creep-adjusted demand on the more tensile fiber is checked against the maturity-based tensile strength $f_t(t)$, and at the first hour where

$$\\sigma_{\\max}(t)\;\\ge\;f_t(t)$$

while the slab is still continuous, a natural (uncontrolled) transverse crack is declared. From that hour the slab is a finite panel with free ends: the restraint fractions drop to the free-end values above and $K_I$ is zero because the crack has already run through the section. A crack is permanent: cutting the joint later cannot restore continuity. The check is only possible where a strength is available; hours without one are skipped, and a run with no strength history at all is reported as such. Comparing the natural-crack hour with the proposed saw-cut hour is what the tool reports as its verdict: a saw-cut that precedes the crack controls the crack location, while one that follows it does not.

A saw-cut does not release the slab by itself. It leaves a notch of normalized depth $\\alpha=a/h$ with an intact ligament below it, which is modeled as a spring in series with the panel. Its axial and rotational compliances and the Mode-I stress-intensity factor at its tip come from fracture-mechanics geometry functions $f_t(\\alpha)$ and $f_b(\\alpha)$:

$$K_I = \\sqrt{h}\\left[\\sigma_{j,c}\\,f_t(\\alpha) + \\sigma_{j,g}\\,\\frac{f_b(\\alpha)}{6}\\right]$$

where $\\sigma_{j,c}$ and $\\sigma_{j,g}$ are the axial and top-fiber bending stresses the joint transmits. Tension and a cooler top surface both open the notch. A notch of ordinary depth is almost as stiff as the uncut section, so the slab stays nearly fully restrained until the creep-adjusted $K_I$ reaches the fracture toughness $K_{IC}(t)$ from the maturity model. At that hour the crack runs through the ligament and the joint is activated: it becomes a free joint, the restraint fractions drop to the free-end values, and $K_I$ returns to zero. If no fracture toughness is available the ligament is treated as intact for the rest of the analysis.

Each change of regime (the saw-cut, a natural crack, or the joint cracking through) releases stress that was built up under the stiffer restraint. At the hour of the change the accumulated axial and bending stresses are each multiplied by the ratio of the new restraint fraction to the old one, evaluated at that hour's stiffness, and the notch takes up its share of the accumulated stress as $K_I$. For an elastic slab this gives exactly the stress the new structure would carry under the whole temperature history; with creep it is an instantaneous elastic unloading, and the creep recovery that follows an unloading is neglected. The model forms a single crack or working joint per panel end and does not subdivide the panel further, so hours where the relieved slab still reaches its strength are reported as a warning that additional cracking is expected.

Concrete relaxes rather than responding purely elastically at early age, so a creep formulation based on the compliance $J(t,t')$ is applied. The compliance matrix is reduced to a lower-triangular operator $B^{-1}$ that converts the temperature history into pseudo-temperatures ($\\Delta T_c^{*}$, $\\Delta T_g^{*}$): the temperature increments whose elastic response, at each hour's own modulus, is that hour's stress increment. The creep-relaxed stress is the running sum of those increments (the operator $B$). Because the sum at hour $t$ depends only on the history up to $t$, the analysis is marched hour by hour, with the cracking and joint-activation checks applied to each relaxed stress as it is produced, so that a change of regime at one hour changes the hours that follow without disturbing those already computed. Drying and autogenous shrinkage are not included, and the temperature profile is represented by its mean and its top-to-bottom difference.
`.trim(),
} as const;
