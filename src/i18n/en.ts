/**
 * English dictionary — the single source of truth for translation keys.
 *
 * The shape of this object defines {@link Dictionary}; every other locale
 * (e.g. {@link ja}) is typed against it, so a missing or misspelt key is a
 * compile error rather than a raw key leaking into the UI.
 *
 * Structure mirrors the component tree and feature ownership. Toast copy lives
 * under the feature that emits it, e.g. `list.toasts.copyFailed`, because
 * `toast()` is the delivery surface rather than the owner of the message.
 *
 * Notes on intentionally untranslated strings:
 * - Style names (Upright, Italic), font weight names (`WEIGHT_LABELS`) and
 *   hierarchical clustering linkage names (`CLUSTERING_METHOD_LABELS`) stay in
 *   English as typography/algorithm proper nouns.
 * - Lowercase section/property/panel labels are lowercase on purpose; the UI
 *   applies `text-transform: capitalize`, which is a no-op for Japanese.
 * - `{{name}}` placeholders are resolved at call time via `resolveTemplate`.
 */
export const en = {
  common: {
    scrollLeft: 'Scroll left',
    scrollRight: 'Scroll right',
    fontStyle: 'Font style',
  },
  panels: {
    cockpit: 'cockpit',
    list: 'list',
    close: 'Close {{title}}',
    open: 'Open {{title}}',
  },
  controlPanel: {
    sections: {
      render: 'render',
      vectorize: 'vectorize',
      analyze: 'analyze',
      cluster: 'cluster',
    },
    render: {
      fonts: 'fonts',
      italic: 'Italic',
      sampleText: 'Sample',
      textSize: 'text size',
      fontSets: {
        system_fonts: 'Local Fonts',
        google_fonts_popular100: 'Google Fonts Top 100',
        google_fonts_popular200: 'Google Fonts Top 200',
        google_fonts_popular300: 'Google Fonts Top 300',
        google_fonts_popular500: 'Google Fonts Top 500',
        google_fonts_popular1000: 'Google Fonts Top 1000',
        google_fonts_popular1500: 'Google Fonts Top 1500',
        google_fonts_all: 'Google Fonts (All)',
      },
    },
    vectorize: {
      model: 'model',
      downloadModel: 'Download Model ({{size}} MB)',
      downloadingModel: 'Downloading Model...',
      downloadFailed: 'Model download failed: {{error}}',
      catalogWarning: 'Some model information could not be loaded.',
      catalogRetry: 'Try again',
    },
    analyze: {
      all: 'All',
      reset: 'Reset to default',
      dragHandle: 'Reorder {{name}}',
      addPlaceholder: 'Add custom axis…',
      addButton: 'Add custom axis',
      removeCustom: 'Remove {{name}}',
    },
    cluster: {
      useAnalyzedAttributes: 'use analyzed attributes',
      zScoring: 'Z-score standardization',
      linkageMethod: 'linkage method',
      pcaPreprocessing: 'PCA preprocessing',
      pcaDimensions: 'PCA dimensions',
      threshold: 'threshold',
      targetClusters: 'target clusters',
    },
    attributeNames: {
      'serif': 'serif',
      'cursive': 'cursive',
      'italic': 'italic',
      'formal': 'formal',
      'delicate': 'delicate',
      'playful': 'playful',
      'legible': 'legible',
      'thin': 'thin',
      'angular': 'angular',
      'artistic': 'artistic',
      'attention-grabbing': 'attention-grabbing',
      'attractive': 'attractive',
      'bad': 'bad',
      'boring': 'boring',
      'calm': 'calm',
      'capitals': 'capitals',
      'charming': 'charming',
      'clumsy': 'clumsy',
      'complex': 'complex',
      'disorderly': 'disorderly',
      'display': 'display',
      'dramatic': 'dramatic',
      'fresh': 'fresh',
      'friendly': 'friendly',
      'gentle': 'gentle',
      'graceful': 'graceful',
      'happy': 'happy',
      'modern': 'modern',
      'monospace': 'mono-space',
      'pretentious': 'pre-tentious',
      'sharp': 'sharp',
      'sloppy': 'sloppy',
      'soft': 'soft',
      'strong': 'strong',
      'technical': 'technical',
      'warm': 'warm',
      'wide': 'wide',
    },
    equalizer: {
      title: 'attribute equalizer',
      heading: 'Attribute Equalizer (Beta)',
      description:
        'Shape how strongly each visual attribute influences clustering. Positive levels emphasize an attribute; negative levels reduce its influence.',
      preset: 'Preset',
      done: 'Done',
      presets: {
        default: 'Default',
        none: 'None',
        custom: 'Custom',
      },
    },
    generate: {
      chooseMode: 'Choose generation mode',
      apply: 'Apply',
      fresh: 'Generate new',
      inPlaceChanged: 'Apply changes and recalculate',
      duplicateChanged: 'Duplicate and recalculate with changes',
    },
  },
  graph: {
    modes: {
      radialTree: 'Radial tree',
      horizontalTree: 'Horizontal tree',
      attributeChart: 'Attribute chart',
      attributeMagnets: 'Attribute magnets',
      scatterPlot: 'Scatter plot',
      shuffleSnap: 'ShuffleSnap',
    },
    magnets: {
      gravity: 'Gravity',
      hint: 'Click to toggle, drag to move, scroll to adjust strength',
      unavailable: 'This attribute has not been analyzed',
    },
    toolbar: {
      select: 'Select',
      move: 'Move',
      zoom: 'Zoom',
      textPreview: 'Text preview',
      autoSelect: 'Auto-select',
      sampleImages: 'Sample images',
      fontNames: 'Font names',
      sampleList: 'Sample list',
      glow: 'Glow',
      filter: 'Filter',
    },
    zoomControls: {
      zoomIn: 'Zoom in',
      resetView: 'Reset view',
      zoomOut: 'Zoom out',
    },
    filterDock: {
      open: 'Open filters',
      close: 'Close filters',
      clear: 'Clear',
      searchPlaceholder: 'Font name, designer, foundry, etc.',
    },
    emptyState: {
      noData: {
        title: 'No data',
        hint: 'Complete processing to display the graph here',
      },
      noMatches: {
        title: 'No matching fonts',
        hint: 'Try a different search or change the filters',
      },
      analysisIncomplete: {
        title: 'Analysis not completed',
        hint: 'Run Analyze in the cockpit to display the graph',
      },
      clusteringIncomplete: {
        title: 'Clustering not completed',
        hint: 'Run Cluster in the cockpit to display the graph',
      },
    },
    selectedFontActions: {
      copy: 'Copy',
      applyToPlugins: 'Apply to plugins',
    },
    utilityControls: {
      undo: 'Undo',
      redo: 'Redo',
      checkForUpdates: 'Check for updates',
      theme: {
        title: 'Theme',
        toggle: 'Toggle theme',
        light: 'Light',
        dark: 'Dark',
        system: 'System',
      },
      language: {
        title: 'Language',
        toggle: 'Change language',
        system: 'System',
        english: 'English',
        japanese: '日本語',
      },
      sessionHistory: {
        title: 'History',
        open: 'Open history',
        empty: 'No history yet',
        loading: 'Loading history...',
        stop: 'Stop',
        openSession: 'Open',
        resume: 'Resume',
        delete: 'Delete',
        undoDelete: 'Undo',
        renameTitle: 'Click to edit title',
        renameFailed: 'Failed to change title',
        status: {
          rendering: 'Rendering',
          vectorizing: 'Vectorizing',
          analyzing: 'Analyzing',
          clustering: 'Clustering',
          stopped: 'Stopped',
        },
        processing: 'Processing',
        progress: 'Progress',
        summary:
          '{{weights}} weights · {{samples}} samples · {{clusters}} clusters',
        deleted: 'Session deleted ("{{text}}")',
      },
      plugins: {
        title: 'Plugins',
        empty: 'No plugins connected.',
        description:
          'Connect the Fontcluster Apply plugin to change fonts directly in design tools.',
        installHintBeforePlug:
          'Launch the Fontcluster Apply plugin in Figma or Adobe Illustrator, then click the',
        installHintAfterPlug: 'icon to apply the selected font.',
        plugIcon: 'plug icon',
        noDocument: 'No document',
        getPlugin: 'Get Fontcluster Apply on Figma',
        illustratorSoon: 'Adobe Illustrator plugin is currently in development',
      },
    },
  },
  list: {
    toasts: {
      copied: 'Copied "{{name}}"',
      copyFailed: 'Failed to copy',
    },
  },
  clipboard: {
    toasts: {
      tips: 'Tips:',
      shiftBefore: 'Hold Shift',
      shiftAfter:
        'while selecting a font to copy the family name directly from the graph.',
      commandBefore: 'Hold Command',
      commandAfter: 'to copy the weight as well.',
    },
  },
  plugins: {
    toasts: {
      applied: 'Applied "{{name}}" to plugin',
      applyFailed: 'Failed to apply font to plugin',
    },
  },
  jobs: {
    toasts: {
      started: 'Job started ("{{text}}")',
      modelDownloadStarted: 'Downloading model "{{model}}"...',
      modelDownloadProgress: '{{percent}}% downloaded',
      modelDownloadCompleted: 'Model "{{model}}" is ready',
      completed: 'Processing completed',
      view: 'View',
      failed: 'Job failed: {{error}}',
    },
  },
  updater: {
    toasts: {
      checking: 'Checking for updates...',
      available: 'New version {{version}} is available!',
      downloading: 'Installing update...',
      installed: 'Update installed',
      applyOnLaunch: 'Update will be applied on the next launch.',
      restart: 'Restart now',
      upToDate: "You're using the latest version.",
      failed: 'Failed to check for updates',
    },
  },
};
