<script lang="ts">
  import { projectDetails, updateProjectDetails } from '$lib/stores/form';
  import type { ProjectDetails } from '$lib/types';

  const FIELDS: { key: Exclude<keyof ProjectDetails, 'description'>; label: string; placeholder: string }[] = [
    { key: 'name', label: 'Project Name', placeholder: 'e.g., SR-69 Northbound Widening' },
    { key: 'number', label: 'Project Number', placeholder: 'e.g., STPAA-0069(512)' },
    { key: 'client', label: 'Client / Owner', placeholder: 'e.g., Alabama DOT' },
    { key: 'preparedBy', label: 'Prepared By', placeholder: 'Name, organization' }
  ];

  const onInput = (key: keyof ProjectDetails) => (e: Event) =>
    updateProjectDetails({ [key]: (e.target as HTMLInputElement | HTMLTextAreaElement).value });
</script>

<fieldset class="space-y-4">
  <legend class="text-lg font-semibold">Project Identification</legend>
  <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
    {#each FIELDS as f}
      <div class="flex flex-col gap-1">
        <label class="font-medium" for="pd-{f.key}">{f.label}</label>
        <input
          id="pd-{f.key}"
          class="border rounded-lg p-2"
          type="text"
          maxlength="200"
          placeholder={f.placeholder}
          value={$projectDetails[f.key]}
          on:input={onInput(f.key)} />
      </div>
    {/each}
    <div class="flex flex-col gap-1 md:col-span-2">
      <label class="font-medium" for="pd-description">Project Description</label>
      <textarea
        id="pd-description"
        class="border rounded-lg p-2"
        rows="3"
        maxlength="2000"
        placeholder="Scope, pavement section, placement notes…"
        value={$projectDetails.description}
        on:input={onInput('description')}></textarea>
      <p class="text-xs text-gray-500">
        Identification fields appear on the report cover and Project Information page. They do not
        affect any calculation.
      </p>
    </div>
  </div>
</fieldset>
