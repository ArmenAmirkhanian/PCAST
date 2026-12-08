<script lang="ts">
  /**
   * ⓘ toggle beside an input label. Opens on click/tap rather than hover so it
   * works on tablets in the field. Content comes from $lib/guidance/inputGuidance.
   */
  import { INPUT_GUIDANCE, type GuidanceKey, type InputGuidance } from '$lib/guidance/inputGuidance';

  export let key: GuidanceKey;
  /** Optional extra line, e.g. the enforced range. */
  export let note = '';

  let open = false;
  $: g = INPUT_GUIDANCE[key] as InputGuidance;
  const id = `help-${key}-${Math.random().toString(36).slice(2, 8)}`;
</script>

<button
  type="button"
  class="ml-1 inline-flex h-4 w-4 items-center justify-center rounded-full border border-blue-400 align-middle text-[10px] font-semibold leading-none text-blue-600 hover:bg-blue-50"
  aria-expanded={open}
  aria-controls={id}
  title="What is this?"
  on:click|preventDefault|stopPropagation={() => (open = !open)}>i</button>

{#if open}
  <span
    {id}
    class="mt-1 block rounded border border-blue-200 bg-blue-50 p-2 text-xs font-normal leading-snug text-gray-800">
    <span class="block">{g.meaning}</span>
    <span class="mt-1 block"><strong>Where to get it:</strong> {g.source}</span>
    {#if g.typical}
      <span class="mt-1 block"><strong>Typical:</strong> {g.typical}</span>
    {/if}
    {#if note}
      <span class="mt-1 block"><strong>Allowed:</strong> {note}</span>
    {/if}
    {#if g.leaveAtDefault}
      <span class="mt-1 block font-medium text-amber-800">
        Leave at the default unless you have test data for this mix or site.
      </span>
    {/if}
  </span>
{/if}
