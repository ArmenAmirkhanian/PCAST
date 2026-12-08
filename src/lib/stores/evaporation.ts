import { derived } from 'svelte/store';
import { projectInfo, weatherHourlyData } from '$lib/stores/form';
import { assessEvaporation, type EvapAssessment } from '$lib/utils/evaporation';

/**
 * ACI 305R plastic-shrinkage evaporation check for the loaded weather series.
 *
 * The concrete temperature is the **delivery temperature** from Project Info,
 * held constant for every hour (see `$lib/utils/evaporation` for why). Null
 * until both a weather series and a delivery temperature exist.
 *
 * One derived store, so the Environment tab, the Stress tab and the report all
 * quote the same numbers.
 */
export const evaporationAssessment = derived<
  [typeof weatherHourlyData, typeof projectInfo],
  EvapAssessment | null
>([weatherHourlyData, projectInfo], ([$rows, $info]) => {
  const tF = $info.deliveryTempF;
  const concreteTempC = tF === '' ? null : ((tF - 32) * 5) / 9;
  return assessEvaporation($rows, concreteTempC);
});
