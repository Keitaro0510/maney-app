// 型の検査のための、グローバルの名前の宣言（D16・D17）

// CDN から読むもの（index.html の <script>）。
// supabase は SDK の型（@supabase/supabase-js。index.html の CDN の版と同じ版を、開発用の依存に入れてある。D19）。Chart は型の定義を入れていないので any
declare const supabase: typeof import('@supabase/supabase-js');
declare const Chart: any;
