<script lang="ts">
  import {
    unitSystem,
    toDisplayThickness, fromDisplayThickness, thicknessUnit, thicknessStep, thicknessPlaceholder,
    toDisplaySpacing, fromDisplaySpacing, spacingUnit, spacingStep, spacingPlaceholder,
    inputDp, valueDp
  } from '$lib/stores/units';
  import { slabLayout, updateSlabLayout, projectInfo } from '$lib/stores/form';
  import { SAW_CUT_HOUR_CHOICES, clockAfterPlacement } from '$lib/utils/time';
  import type { UnitSystem } from '$lib/types';
  import FieldHelp from '$lib/components/ui/FieldHelp.svelte';
  import { sharedInputErrors } from '$lib/stores/validation';

  const JOINT_TYPES = ['Aggregate Interlock', 'Aggregate Interlock with Dowels'] as const;

  let sys: UnitSystem;
  $: sys = $unitSystem;

  // Track the decimal precision the user last typed for each field.
  // Initialized from the canonical value so restored sessions display correctly.
  let thicknessDp = (() => { const v = $slabLayout.thickness; return v === '' ? 0 : valueDp(v); })();
  let spacingDp   = (() => { const v = $slabLayout.jointSpacing; return v === '' ? 0 : valueDp(v); })();

  let thicknessVal: number | '' = '';
  let spacingVal: number | '' = '';

  $: {
    const v = $slabLayout.thickness;
    thicknessVal = v === '' ? '' : parseFloat(toDisplayThickness(v as number, sys).toFixed(thicknessDp));
  }
  $: {
    const v = $slabLayout.jointSpacing;
    spacingVal = v === '' ? '' : parseFloat(toDisplaySpacing(v as number, sys).toFixed(spacingDp));
  }

  // Track which system each field was last manually entered in.
  // When it differs from the current system, show a conversion note.
  let thicknessEnteredInSys: UnitSystem | null = null;
  let spacingEnteredInSys: UnitSystem | null = null;

  $: thicknessConverted = thicknessEnteredInSys !== null && thicknessEnteredInSys !== sys && $slabLayout.thickness !== '';
  $: spacingConverted   = spacingEnteredInSys   !== null && spacingEnteredInSys   !== sys && $slabLayout.jointSpacing !== '';

  function sysLabel(s: UnitSystem): string { return s === 'us' ? 'Imperial' : 'Metric'; }

  function onThicknessChange(e: Event) {
    const raw = (e.target as HTMLInputElement).value;
    if (raw !== '') thicknessDp = inputDp(raw);
    thicknessEnteredInSys = sys;
    const asNum = raw === '' ? '' : Number(raw);
    const canonical = asNum === '' ? '' : fromDisplayThickness(asNum as number, sys);
    updateSlabLayout({ thickness: canonical as number | '' });
  }

  function onSpacingChange(e: Event) {
    const raw = (e.target as HTMLInputElement).value;
    if (raw !== '') spacingDp = inputDp(raw);
    spacingEnteredInSys = sys;
    const asNum = raw === '' ? '' : Number(raw);
    const canonical = asNum === '' ? '' : fromDisplaySpacing(asNum as number, sys);
    updateSlabLayout({ jointSpacing: canonical as number | '' });
  }
</script>

<div class="space-y-4">
  <div class="flex flex-col gap-1">
    <label class="font-medium" for="slab-thickness">
      Slab Thickness ({thicknessUnit(sys)})<FieldHelp key="thickness" />
    </label>
    <input
      id="slab-thickness"
      type="number"
      class="border rounded-lg p-2"
      class:border-red-500={!!$sharedInputErrors.thickness}
      value={thicknessVal}
      min="0"
      step={thicknessStep(sys)}
      placeholder={thicknessPlaceholder(sys)}
      inputmode="decimal"
      on:change={onThicknessChange} />
    {#if $sharedInputErrors.thickness}
      <p class="text-xs text-red-700">{$sharedInputErrors.thickness}</p>
    {/if}
    {#if thicknessConverted}
      <p class="text-xs text-red-600">Value automatically converted from {sysLabel(thicknessEnteredInSys as UnitSystem)} system; may contain some conversion error.</p>
    {/if}
  </div>

  <div class="flex flex-col gap-1">
    <label class="font-medium" for="joint-spacing">
      Joint Spacing ({spacingUnit(sys)})<FieldHelp key="jointSpacing" />
    </label>
    <input
      id="joint-spacing"
      type="number"
      class="border rounded-lg p-2"
      class:border-red-500={!!$sharedInputErrors.jointSpacing}
      value={spacingVal}
      min="0"
      step={spacingStep(sys)}
      placeholder={spacingPlaceholder(sys)}
      inputmode="decimal"
      on:change={onSpacingChange} />
    {#if $sharedInputErrors.jointSpacing}
      <p class="text-xs text-red-700">{$sharedInputErrors.jointSpacing}</p>
    {/if}
    <p class="text-xs text-gray-600">
      The model analyzes one slab strip between two parallel joints, so it takes a single spacing.
      Enter the transverse joint spacing (the panel length along the paving direction). If the
      transverse and longitudinal spacings differ, enter the larger one. Longer panels develop
      higher curling and friction stresses, so the larger spacing generally governs. To check the other
      direction, re-run with the smaller spacing.
    </p>
    {#if spacingConverted}
      <p class="text-xs text-red-600">Value automatically converted from {sysLabel(spacingEnteredInSys as UnitSystem)} system; may contain some conversion error.</p>
    {/if}
  </div>

  <div class="flex flex-col gap-1">
    <label class="font-medium" for="saw-cut-hour">Expected Saw Cutting Time (hours after placement)</label>
    <select
      id="saw-cut-hour"
      class="border rounded-lg p-2"
      bind:value={$slabLayout.sawCutHoursAfter}>
      <option value="" disabled selected>Select hours after placement…</option>
      {#each SAW_CUT_HOUR_CHOICES as h}
        {@const clock = clockAfterPlacement($projectInfo.date, $projectInfo.startHour, h)}
        <option value={h}>+{h} {h === 1 ? 'hour' : 'hours'}{clock ? ` (${clock})` : ''}</option>
      {/each}
    </select>
    <p class="text-xs text-gray-600">
      Counted from the placement start time on the Project Info tab
      {#if $projectInfo.startHour}({clockAfterPlacement($projectInfo.date, $projectInfo.startHour, 0)}){/if}.
      The clock time shown is for reference and moves with the placement time; the hours after
      placement are what the analysis uses. The Analysis tab reports the latest time the joint
      can be cut before the slab is predicted to crack on its own.
    </p>
  </div>

  <div class="flex flex-col gap-1">
    <label class="font-medium" for="joint-type">Joint Type</label>
    <select
      id="joint-type"
      class="border rounded-lg p-2"
      bind:value={$slabLayout.jointType}>
      {#each JOINT_TYPES as option}
        <option value={option}>{option}</option>
      {/each}
    </select>
  </div>

  <div class="flex flex-col gap-1">
    <label class="font-medium" for="base-type">Base Type</label>
    <input
      id="base-type"
      class="border rounded-lg p-2 bg-gray-50 text-gray-700"
      bind:value={$slabLayout.baseType}
      readonly
      aria-readonly="true"
      aria-describedby="base-type-note" />
    <p id="base-type-note" class="text-xs text-gray-500">
      Fixed. The thermal and stress models assume the slab rests on an unbound granular
      base; stabilized (cement-treated, lean concrete) and asphalt bases are outside the
      current scope of the tool.
    </p>
  </div>
</div>
