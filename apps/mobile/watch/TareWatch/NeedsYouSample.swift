#if DEBUG
  /// Made-up rows for previews and simulator screenshots (`-TareWatchSampleData YES`).
  enum NeedsYouSample {
    static let json = """
      {"v":1,"count":4,"sentAt":"2026-12-21T10:00:00.000Z","items":[
      {"id":"a","kind":"approval","project":"tare","title":"#12 Watch app","text":"xcodebuild -scheme TareWatch -sdk watchsimulator build","since":"2026-12-21T09:52:00.000Z","urgent":true,"actions":[{"id":"approve:accept","label":"Allow once","tone":"primary"},{"id":"approve:decline","label":"Decline","tone":"secondary"}],"note":null},
      {"id":"q","kind":"question","project":"marketing site","title":"#4 Pricing page copy","text":"Which headline should go on the pricing page?","since":"2026-12-21T09:40:00.000Z","urgent":false,"actions":[{"id":"option:0","label":"Plain and short","tone":"secondary"},{"id":"option:1","label":"The longer one","tone":"secondary"},{"id":"text","label":"Reply","tone":"primary"}],"note":null},
      {"id":"w","kind":"waiting","project":"tare","title":"Orchestrator","text":"Waiting on you. Open the conversation on your phone to see what it needs.","since":"2026-12-21T09:10:00.000Z","urgent":false,"actions":[],"note":null},
      {"id":"m","kind":"decision","project":null,"title":"Memory","text":"2 saved memories are due for review","since":"2026-12-21T08:00:00.000Z","urgent":false,"actions":[{"id":"decide:review","label":"Review","tone":"primary"}],"note":null}
      ],"conversations":[
      {"id":"talk:a","project":"tare","title":"Watch app","general":false},
      {"id":"talk:q","project":"marketing site","title":"Pricing page copy","general":false},
      {"id":"talk:o","project":"tare","title":"Orchestrator","general":true}
      ],"talk":{"id":"t","conversationId":"talk:a","state":"done","text":"The watch app builds. Two tests still fail, both in the complication.","more":true,"itemId":null}}
      """
  }
#endif
