/**
 * Styling shared by the temperature-vs-depth profile chart on the Results tab
 * and its copy in the PDF report, so the two always look the same.
 *
 * Each plotted hour gets a colour from a blue (placement) → red (last hour)
 * spectrum, a dash pattern that differs from its neighbours, and, when few
 * enough hours are plotted, an "N h" label at the line's surface end. Nearby
 * hours have nearly the same colour, so the label and the dash are what let a
 * reader tell lines apart, in colour or in a greyscale print (TAC #79).
 */

/** Above this many plotted hours the labels would crowd; the legend is used instead. */
export const MAX_LABELLED_HOURS = 12;

const DASHES = ['solid', 'dash', 'dot', 'dashdot'] as const;

/** Spectrum colour for `hour`: blue at placement, red at `lastHour`. */
export function hourColor(hour: number, lastHour = 71): string {
  const t = lastHour > 0 ? Math.min(Math.max(hour / lastHour, 0), 1) : 0;
  const hue = Math.round(240 * (1 - t)); // 240 = blue, 0 = red
  return `hsl(${hue}, 90%, 45%)`;
}

/** Dash pattern for the `index`-th plotted hour (in ascending hour order). */
export function hourDash(index: number): (typeof DASHES)[number] {
  return DASHES[index % DASHES.length];
}

export type ProfileLabel = {
  hour: number;
  /** Temperature at the slab surface, in the plotted unit. */
  surfaceTemp: number;
  /** Depth of the surface point, in the plotted unit (normally 0). */
  surfaceDepth: number;
};

/** Height of one label row, px. */
const ROW_PX = 15;

/**
 * Plotly annotations that write "N h" at the surface end of each profile.
 *
 * Labels whose surface temperatures fall within ~5% of the plotted temperature
 * span of each other are stacked into separate rows above the plot rather than
 * drawn on top of one another. Returns no labels when more than
 * MAX_LABELLED_HOURS hours are plotted. `extraTopMargin` is the room the rows
 * need above the plot area.
 */
export function hourLabelAnnotations(
  series: ProfileLabel[],
  tempSpan: number
): { annotations: Record<string, unknown>[]; extraTopMargin: number } {
  if (!series.length || series.length > MAX_LABELLED_HOURS) {
    return { annotations: [], extraTopMargin: 0 };
  }
  const minGap = Math.max(tempSpan, 1e-6) * 0.05;
  const rowLastX: number[] = [];
  const annotations = [...series]
    .sort((a, b) => a.surfaceTemp - b.surfaceTemp)
    .map((s) => {
      let row = rowLastX.findIndex((x) => s.surfaceTemp - x >= minGap);
      if (row === -1) {
        row = rowLastX.length;
        rowLastX.push(s.surfaceTemp);
      } else {
        rowLastX[row] = s.surfaceTemp;
      }
      return {
        x: s.surfaceTemp,
        y: s.surfaceDepth,
        xref: 'x',
        yref: 'y',
        text: `<b>${s.hour} h</b>`,
        showarrow: false,
        xanchor: 'center',
        yanchor: 'bottom',
        yshift: 3 + row * ROW_PX,
        font: { size: 11, color: hourColor(s.hour) },
        bgcolor: 'rgba(255,255,255,0.85)'
      };
    });
  return { annotations, extraTopMargin: rowLastX.length * ROW_PX + 4 };
}
