package com.pilotefl.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.util.SizeF;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Widget d'écran d'accueil « Cours de la semaine » (3.41) : plus fortes baisses et hausses des cours d'achat,
 * avec l'icône du produit, son cours et une pastille ▼/▲, et les alertes de prix déclenchées.
 * La mise en page s'adapte à la taille : 2 × 2 = l'essentiel, plus grand = plus de lignes, bandeau d'alerte et source.
 * Un toucher ouvre l'appli sur la page Cours.
 */
public class CoursWidget extends AppWidgetProvider {

    /** Hauteurs en dp de la mise en page widget_cours, pour savoir combien de lignes tiennent. */
    private static final int PAD_V = 26, HEADER = 36, LIST_TOP = 6, ROW = 32, ROW_SMALL = 38, BANNER = 44, FOOT = 19;
    private static final long HORS_LIGNE = 30L * 3600000L;

    /** Tailles proposées à Android 12 et plus (il prend la plus grande qui tient dans le widget). */
    private static final int[][] TAILLES = {
        { 110, 110 }, { 110, 150 }, { 180, 110 }, { 180, 150 },
        { 250, 110 }, { 250, 150 }, { 250, 190 }, { 250, 250 }, { 250, 320 }, { 250, 420 },
    };

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        renderAll(ctx);
        final Context app = ctx.getApplicationContext();
        final PendingResult pending = goAsync();
        new Thread(new Runnable() {
            @Override public void run() {
                try {
                    Veille.refreshCours(app);
                    renderAll(app);
                } catch (Exception e) {
                    /* hors connexion : le dernier résumé reste affiché */
                } finally {
                    pending.finish();
                }
            }
        }).start();
        CheckJob.schedule(ctx);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager mgr, int id, Bundle opts) {
        render(ctx, mgr, id);
    }

    @Override
    public void onEnabled(Context ctx) { CheckJob.schedule(ctx); }

    /** Redessine tous les widgets posés avec les dernières données enregistrées (sans réseau). */
    static void renderAll(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        for (int id : mgr.getAppWidgetIds(new ComponentName(ctx, CoursWidget.class))) render(ctx, mgr, id);
    }

    private static void render(Context ctx, AppWidgetManager mgr, int id) {
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                Map<SizeF, RemoteViews> m = new HashMap<>();
                for (int[] t : TAILLES) m.put(new SizeF(t[0], t[1]), build(ctx, t[0], t[1]));
                mgr.updateAppWidget(id, new RemoteViews(m));
            } else {
                // Avant Android 12 : largeur mini (portrait) et hauteur maxi (portrait) annoncées par le lanceur
                Bundle o = mgr.getAppWidgetOptions(id);
                int w = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 250);
                int h = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 110);
                mgr.updateAppWidget(id, build(ctx, w > 0 ? w : 250, h > 0 ? h : 110));
            }
        } catch (Exception e) { /* lanceur indisponible : prochain passage */ }
    }

    /** Construit le widget pour une taille donnée (dp). */
    static RemoteViews build(Context ctx, int w, int h) {
        SharedPreferences sp = Veille.prefs(ctx);
        String pkg = ctx.getPackageName();
        RemoteViews v = new RemoteViews(pkg, R.layout.widget_cours);
        boolean small = w < 200;
        long now = System.currentTimeMillis();
        // Données d'avant la 3.41 (sans lignes détaillées) : affichées comme « en chargement » jusqu'au rafraîchissement
        long maj = sp.contains("w_dnj") ? sp.getLong("w_maj", 0) : 0;
        String sem = sp.getString("w_sem", "");

        // En-tête
        float dp = ctx.getResources().getDisplayMetrics().density;
        if (small) {
            // 2 × 2 : sans logo, pour laisser la place au titre et à la pastille d'alertes
            v.setViewPadding(android.R.id.background, px(12, dp), px(12, dp), px(12, dp), px(10, dp));
            v.setViewVisibility(R.id.w_logo, View.GONE);
        }
        v.setTextViewText(R.id.w_title, small ? "Cours F&L" : "Pilote F&L · Cours de la semaine");
        String sub;
        if (maj == 0) sub = small ? "Pilote F&L" : "Touchez pour ouvrir l'appli";
        else if (now - maj > HORS_LIGNE) sub = (small ? "Hors ligne · " : "Hors connexion · cours du ") + jour(maj);
        else if (small) sub = sem.isEmpty() ? "à jour " + heure(maj) : "Semaine " + sem;
        else sub = (sem.isEmpty() ? "" : "Semaine " + sem + " · ") + "à jour " + (memeJour(maj, now) ? "à " + heure(maj) : "le " + jour(maj));
        v.setTextViewText(R.id.w_sub, sub);

        // Place disponible pour les lignes
        int avail = h - PAD_V - HEADER - LIST_TOP;
        List<String[]> hits = Veille.hits(ctx);
        boolean banner = !hits.isEmpty() && !small && avail - BANNER >= 2 * ROW;
        if (banner) {
            avail -= BANNER;
            String t = hits.get(0)[2];
            if (hits.size() > 1) t += " · +" + (hits.size() - 1) + (hits.size() > 2 ? " autres alertes" : " autre alerte");
            v.setViewVisibility(R.id.w_banner, View.VISIBLE);
            v.setTextViewText(R.id.w_banner_t, t);
        } else if (!hits.isEmpty()) {
            v.setViewVisibility(R.id.w_chip, View.VISIBLE);
            v.setTextViewText(R.id.w_chip_n, String.valueOf(hits.size()));
            // Avec la pastille, titre court pour qu'il ne soit pas coupé
            if (!small && w < 340) v.setTextViewText(R.id.w_title, "Cours de la semaine");
        }
        boolean foot = !small && h >= 230;
        if (foot) avail -= FOOT;

        List<JSONObject> dn = rows(sp.getString("w_dnj", "[]")), up = rows(sp.getString("w_upj", "[]"));
        int k = Math.min(Math.max(1, avail / (small ? ROW_SMALL : ROW)), dn.size() + up.size());
        int nd = Math.min(dn.size(), (k + 1) / 2);
        int nu = Math.min(up.size(), k - nd);
        nd = Math.min(dn.size(), k - nu);

        v.removeAllViews(R.id.w_list);
        if (maj == 0) {
            if (small) empty(v, 0, "Cours en route", "Touchez pour ouvrir l'appli");
            else empty(v, R.drawable.prod_autre, "Chargement des cours…", "Les cours d'achat arrivent dès que le téléphone est en ligne.");
        } else if (sp.getInt("w_n", 0) == 0) {
            empty(v, small ? 0 : R.drawable.prod_autre, "Pas de nouveaux cours", small ? "Rien depuis 3 semaines" : "Rien de publié par la Commission européenne depuis 3 semaines.");
        } else if (k == 0) {
            empty(v, small ? 0 : R.drawable.prod_autre, "Cours stables", small ? "Moins de 1 % de variation" : "Aucun produit ne bouge de plus de 1 % cette semaine.");
        } else {
            boolean prix = w >= 230;
            for (int i = 0; i < nd; i++) v.addView(R.id.w_list, row(pkg, dn.get(i), false, prix, small));
            for (int i = 0; i < nu; i++) v.addView(R.id.w_list, row(pkg, up.get(i), true, prix, small));
        }
        if (foot) v.setViewVisibility(R.id.w_foot, View.VISIBLE);
        if (small) v.setTextViewTextSize(R.id.w_empty_s, TypedValue.COMPLEX_UNIT_SP, 11.5f);

        Intent open = new Intent(ctx, MainActivity.class)
            .putExtra("page", "marche")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        v.setOnClickPendingIntent(android.R.id.background, PendingIntent.getActivity(ctx, 1, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        return v;
    }

    private static void empty(RemoteViews v, int icon, String t, String s) {
        v.setViewVisibility(R.id.w_list, View.GONE);
        v.setViewVisibility(R.id.w_fill, View.GONE);
        v.setViewVisibility(R.id.w_empty, View.VISIBLE);
        // icon = 0 : petit widget, texte seul
        if (icon == 0) v.setViewVisibility(R.id.w_empty_icon, View.GONE);
        else v.setImageViewResource(R.id.w_empty_icon, icon);
        v.setTextViewText(R.id.w_empty_t, t);
        v.setTextViewText(R.id.w_empty_s, s);
    }

    private static RemoteViews row(String pkg, JSONObject r, boolean hausse, boolean prix, boolean small) {
        RemoteViews row = new RemoteViews(pkg, small ? R.layout.widget_row_small : R.layout.widget_row);
        String nom = r.optString("n");
        double c = r.optDouble("c", 0), p = r.optDouble("p", 0);
        row.setImageViewResource(R.id.r_icon, icone(nom));
        row.setTextViewText(R.id.r_name, nom);
        if (prix && p > 0) row.setTextViewText(R.id.r_price, Veille.eur(p));
        else row.setViewVisibility(R.id.r_price, View.GONE);
        String pct = (hausse ? "▲ " : "▼ ") + (Math.abs(c) < 10 ? String.format(Locale.FRANCE, "%.1f", Math.abs(c)) : String.valueOf(Math.round(Math.abs(c)))) + " %";
        row.setViewVisibility(hausse ? R.id.r_dn : R.id.r_up, View.GONE);
        row.setViewVisibility(hausse ? R.id.r_up : R.id.r_dn, View.VISIBLE);
        row.setTextViewText(hausse ? R.id.r_up : R.id.r_dn, pct);
        return row;
    }

    /** Icône vectorielle du produit (dessins de l'appli, tools/widget-icons.mjs), sinon une feuille. */
    static int icone(String nom) {
        switch (nom) {
            case "Tomate": return R.drawable.prod_tomate;
            case "Pomme": return R.drawable.prod_pomme;
            case "Poire": return R.drawable.prod_poire;
            case "Clémentine": return R.drawable.prod_clementine;
            case "Chou-fleur": return R.drawable.prod_choufleur;
            case "Concombre": return R.drawable.prod_concombre;
            case "Raisin": return R.drawable.prod_raisin;
            case "Kiwi": return R.drawable.prod_kiwi;
            case "Aubergine": return R.drawable.prod_aubergine;
            case "Melon": return R.drawable.prod_melon;
            case "Pêche / nectarine": return R.drawable.prod_peche;
            case "Abricot": return R.drawable.prod_abricot;
            default: return R.drawable.prod_autre;
        }
    }

    private static List<JSONObject> rows(String json) {
        List<JSONObject> l = new ArrayList<>();
        try {
            JSONArray a = new JSONArray(json);
            for (int i = 0; i < a.length(); i++) l.add(a.getJSONObject(i));
        } catch (Exception e) { /* données d'une ancienne version : le prochain rafraîchissement les recrée */ }
        return l;
    }

    private static int px(int dp, float density) { return Math.round(dp * density); }

    private static String jour(long t) { return new SimpleDateFormat("dd/MM", Locale.FRANCE).format(new Date(t)); }

    private static String heure(long t) { return new SimpleDateFormat("HH'h'mm", Locale.FRANCE).format(new Date(t)); }

    private static boolean memeJour(long a, long b) { return jour(a).equals(jour(b)) && Math.abs(a - b) < 86400000L; }
}
