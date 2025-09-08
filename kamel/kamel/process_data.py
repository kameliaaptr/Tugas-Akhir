#!/usr/bin/env python3
import pandas as pd
import numpy as np
from sklearn.cluster import DBSCAN
from sklearn.preprocessing import StandardScaler
import os
import geoip2.database
import math
import json

# -------------------------
# Config / constants
# -------------------------
INPUT_CSV = "Project data TA.csv"   # ganti kalau perlu
GEOIP_DB = "GeoLite2-City.mmdb"
OUTPUT_DIR = "output"

# -------------------------
# Helpers
# -------------------------
def ensure_output_dir():
    if not os.path.exists(OUTPUT_DIR):
        os.makedirs(OUTPUT_DIR)

def write_json(path, obj):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=2, ensure_ascii=False)

# -------------------------
# Pipeline
# -------------------------
def setup_environment():
    """Membuat folder output dan memastikan GeoIP DB ada."""
    print("Mempersiapkan lingkungan...")
    ensure_output_dir()
    if not os.path.exists(GEOIP_DB):
        print(f"File database '{GEOIP_DB}' tidak ditemukan. Silakan unduh GeoLite2-City.mmdb dari MaxMind dan letakkan di folder ini.")
        return False
    return True

def load_and_clean_data(filepath):
    """Memuat data CSV dan parsing timestamp sesuai format awalmu."""
    print(f"[1/6] Memuat dan membersihkan data dari '{filepath}' ...")
    df = pd.read_csv(filepath)
    # kolom Timestamp sesuai contoh sebelumnya: 'Aug 12, 2024 @ 13:45:01.123456'
    df['Timestamp'] = pd.to_datetime(df['Timestamp'], format='%b %d, %Y @ %H:%M:%S.%f', errors='coerce')
    df.dropna(subset=['Timestamp'], inplace=True)
    # Pastikan kolom 'Count' ada (jika tidak ada, anggap 1 per row)
    if 'Count' not in df.columns:
        df['Count'] = 1
    print(f"Data berhasil dimuat. {len(df)} baris valid setelah parsing Timestamp.")
    return df

def enrich_features(df):
    """Tambahkan feature waktu (hour, day_of_week, date, month, week_of_month) dan geolokasi."""
    print("[2/6] Mengekstrak fitur waktu...")
    df['hour'] = df['Timestamp'].dt.hour
    df['day_of_week'] = df['Timestamp'].dt.day_name()
    df['date'] = df['Timestamp'].dt.date
    df['month'] = df['Timestamp'].dt.month
    # minggu dalam bulan: ceil(day / 7)
    df['week_of_month'] = df['Timestamp'].apply(lambda d: math.ceil(d.day / 7))

    print("[3/6] Menambahkan data geolokasi dari GeoLite2 (bisa memakan waktu)...")
    unique_ips = df['Source IP'].unique()
    location_cache = {}
    reader = geoip2.database.Reader(GEOIP_DB)
    for ip in unique_ips:
        try:
            resp = reader.city(ip)
            location_cache[ip] = {
                'latitude': resp.location.latitude,
                'longitude': resp.location.longitude,
                'city': resp.city.name,
                'country': resp.country.name
            }
        except Exception:
            location_cache[ip] = {'latitude': None, 'longitude': None, 'city': None, 'country': None}
    reader.close()

    # Map ke kolom
    df['latitude'] = df['Source IP'].map(lambda ip: location_cache.get(ip, {}).get('latitude'))
    df['longitude'] = df['Source IP'].map(lambda ip: location_cache.get(ip, {}).get('longitude'))
    df['city'] = df['Source IP'].map(lambda ip: location_cache.get(ip, {}).get('city'))
    # Jika kolom Country sudah ada di CSV, biarkan; kalau tidak, isi dari lookup
    if 'Country' not in df.columns:
        df['Country'] = df['Source IP'].map(lambda ip: location_cache.get(ip, {}).get('country'))

    
    #hitung baris semeblum di bersihkan dan setelah di bersihkan
    before = len(df)
    df = df.dropna(subset=['latitude', 'longitude']).copy()
    after = len(df)
    print(f"Geolokasi ditambahkan. {after} baris tersisa dengan koordinat (dihapus {before - after} tanpa lokasi).")
    return df

def perform_clustering(df):
    """Jalankan DBSCAN berdasarkan latitude, longitude, hour (dist standar)."""
    print("[4/6] Menjalankan DBSCAN (clustering)...")
    sample_size = 40000
    if len(df) > sample_size:
        df_for_clustering = df.sample(n=sample_size, random_state=42).copy()
        use_sample = True
    else:
        df_for_clustering = df.copy()
        use_sample = False

    features = df_for_clustering[['latitude', 'longitude', 'hour']].values
    scaler = StandardScaler()
    features_scaled = scaler.fit_transform(features)
    db = DBSCAN(eps=0.3, min_samples=10, metric='euclidean')
    labels = db.fit_predict(features_scaled)
    df_for_clustering['cluster'] = labels

    if use_sample:
        # merge labels back to original by index (others get NaN)
        df = df.merge(df_for_clustering[['cluster']], left_index=True, right_index=True, how='left')
    else:
        df = df_for_clustering

    n_clusters = len(set(labels)) - (1 if -1 in labels else 0)
    n_noise = list(labels).count(-1)
    print(f"Clustering selesai: {n_clusters} cluster terdeteksi, {n_noise} noise.")
    return df

def aggregate_data(df):
    """Buat semua agregasi dan keluarkan DataFrame / structures yang dibutuhkan frontend."""
    print("[5/6] Membuat data agregat untuk dashboard...")

    # dasar: per jam & per hari (overall)
    attacks_by_hour = df.groupby('hour')['Count'].sum().reset_index().sort_values('hour')
    attacks_by_hour.rename(columns={'Count': 'total_attacks'}, inplace=True)

    days_order = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
    attacks_by_day = df.groupby('day_of_week')['Count'].sum().reindex(days_order).fillna(0).reset_index()
    attacks_by_day.rename(columns={'Count': 'total_attacks'}, inplace=True)

    # Top 20 overall
    top_countries = df.groupby('Country')['Count'].sum().nlargest(20).reset_index()
    top_attacks = df.groupby('Attack Name')['Count'].sum().nlargest(20).reset_index()
    top_ips = df.groupby('Source IP')['Count'].sum().nlargest(20).reset_index().rename(columns={'Source IP': 'Source_IP'})

    # Weekly top20 (per month & week_of_month)
    top_countries_weekly = (
        df.groupby(['month', 'week_of_month', 'Country'])['Count']
        .sum()
        .reset_index()
        .sort_values(['month', 'week_of_month', 'Count'], ascending=[True, True, False])
        .groupby(['month', 'week_of_month'])
        .head(20)
    )
    top_attacks_weekly = (
        df.groupby(['month', 'week_of_month', 'Attack Name'])['Count']
        .sum()
        .reset_index()
        .sort_values(['month', 'week_of_month', 'Count'], ascending=[True, True, False])
        .groupby(['month', 'week_of_month'])
        .head(20)
    )
    top_ips_weekly = (
        df.groupby(['month', 'week_of_month', 'Source IP'])['Count']
        .sum()
        .reset_index()
        .sort_values(['month', 'week_of_month', 'Count'], ascending=[True, True, False])
        .groupby(['month', 'week_of_month'])
        .head(20)
        .rename(columns={'Source IP': 'Source_IP'})
    )

    # Weekly distributions (hour & day)
    weekly_attacks_by_hour = (
        df.groupby(['month', 'week_of_month', 'hour'])['Count']
        .sum()
        .reset_index()
        .sort_values(['month', 'week_of_month', 'hour'])
    )

    weekly_attacks_by_day = (
        df.groupby(['month', 'week_of_month', 'day_of_week'])['Count']
        .sum()
        .reset_index()
    )
    weekly_attacks_by_day['day_of_week'] = pd.Categorical(
        weekly_attacks_by_day['day_of_week'], categories=days_order, ordered=True
    )
    weekly_attacks_by_day = weekly_attacks_by_day.sort_values(['month', 'week_of_month', 'day_of_week'])

    # Heatmap: overall hours x days
    hour_day = df.groupby(['day_of_week', 'hour'])['Count'].sum().reset_index()
    hour_day['day_of_week'] = pd.Categorical(hour_day['day_of_week'], categories=days_order, ordered=True)
    hour_day = hour_day.sort_values(['day_of_week', 'hour'])

    # Map data (for leaflet)
    map_data = df.dropna(subset=['cluster']).copy()
    map_data = map_data[['latitude', 'longitude', 'Attack Name', 'Country', 'city', 'cluster', 'hour', 'day_of_week', 'month', 'week_of_month']]
    map_data['cluster'] = map_data['cluster'].astype(int)

    # Cluster summary
    cluster_rows = []
    clustered_points = df.dropna(subset=['cluster'])
    cluster_sizes = clustered_points[clustered_points['cluster'] != -1]['cluster'].value_counts().sort_values(ascending=False)
    display_id_map = {orig: i+1 for i, orig in enumerate(cluster_sizes.index.tolist())}

    for orig_label, group in clustered_points.groupby('cluster'):
        if orig_label == -1:
            continue
        hour_dist = group['hour'].value_counts().sort_index()
        day_dist = group['day_of_week'].value_counts()
        cluster_rows.append({
            'original_label': int(orig_label),
            'cluster_id': int(display_id_map.get(orig_label, -1)),
            'num_points': int(len(group)),
            'centroid_lat': float(group['latitude'].mean()),
            'centroid_lon': float(group['longitude'].mean()),
            'top_attack': group['Attack Name'].value_counts().idxmax() if not group['Attack Name'].empty else None,
            'top_country': group['Country'].value_counts().idxmax() if not group['Country'].empty else None,
            'time_start': group['Timestamp'].min().isoformat() if not group['Timestamp'].empty else None,
            'time_end': group['Timestamp'].max().isoformat() if not group['Timestamp'].empty else None,
            'hour_distribution': [{'hour': int(h), 'count': int(c)} for h, c in hour_dist.items()],
            'day_distribution': [{'day': d, 'count': int(c)} for d, c in day_dist.items()],
        })
    cluster_summary = pd.DataFrame(cluster_rows).sort_values('cluster_id') if cluster_rows else pd.DataFrame(columns=[
        'original_label','cluster_id','num_points','centroid_lat','centroid_lon','top_attack','top_country','time_start','time_end','hour_distribution','day_distribution'
    ])

    # Paket hasil
    aggregated_results = {
        'attacks_by_hour': attacks_by_hour,
        'attacks_by_day': attacks_by_day,
        'top_countries': top_countries,
        'top_attacks': top_attacks,
        'top_ips': top_ips,
        'top_countries_weekly': top_countries_weekly,
        'top_attacks_weekly': top_attacks_weekly,
        'top_ips_weekly': top_ips_weekly,
        'weekly_attacks_by_hour': weekly_attacks_by_hour,
        'weekly_attacks_by_day': weekly_attacks_by_day,
        'hour_day_heatmap': hour_day,
        'map_data': map_data,
        'cluster_summary': cluster_summary
    }
    return aggregated_results

def export_to_json(results, df_full):
    """Simpan semua DataFrame ke JSON + buat combined data.json untuk front-end."""
    print("[6/6] Mengekspor hasil ke file JSON di folder 'output'...")

    for name, df_res in results.items():
        output_path = os.path.join(OUTPUT_DIR, f'{name}.json')
        try:
            # jika object pandas DataFrame / Series
            if hasattr(df_res, "to_json"):
                df_res.to_json(output_path, orient='records', indent=2, force_ascii=False)
            else:
                # fallback: konversi ke list/dict
                write_json(output_path, df_res)
        except Exception:
            # ultimate fallback
            write_json(output_path, pd.DataFrame(df_res).to_dict(orient='records'))
        print(f"  -> Berhasil menyimpan '{output_path}'")

    # Combined payload untuk frontend (lebih praktis)
    combined = {
        "meta": {
            "total_rows": int(len(df_full)),
            "unique_ips": int(df_full['Source IP'].nunique()),
            "unique_countries": int(df_full['Country'].nunique() if 'Country' in df_full.columns else 0),
            "date_range": f"{df_full['Timestamp'].min().date()} - {df_full['Timestamp'].max().date()}"
        },
        "attacks_by_hour": results['attacks_by_hour'].to_dict(orient='records'),
        "attacks_by_day": results['attacks_by_day'].to_dict(orient='records'),
        "top_countries": results['top_countries'].to_dict(orient='records'),
        "top_attacks": results['top_attacks'].to_dict(orient='records'),
        "top_ips": results['top_ips'].to_dict(orient='records'),
        "weekly_attacks_by_hour": results['weekly_attacks_by_hour'].to_dict(orient='records'),
        "weekly_attacks_by_day": results['weekly_attacks_by_day'].to_dict(orient='records'),
        "top_countries_weekly": results['top_countries_weekly'].to_dict(orient='records'),
        "top_attacks_weekly": results['top_attacks_weekly'].to_dict(orient='records'),
        "top_ips_weekly": results['top_ips_weekly'].to_dict(orient='records'),
        "hour_day_heatmap": results['hour_day_heatmap'].to_dict(orient='records'),
        "map_data": results['map_data'].to_dict(orient='records'),
        "cluster_summary": results['cluster_summary'].to_dict(orient='records')
    }
    combined_path = os.path.join(OUTPUT_DIR, "data.json")
    write_json(combined_path, combined)
    print(f"  -> Berhasil menyimpan combined payload '{combined_path}'")

def main():
    if not setup_environment():
        return

    if not os.path.exists(INPUT_CSV):
        print(f"File input CSV '{INPUT_CSV}' tidak ditemukan. Letakkan file dan jalankan kembali.")
        return

    df = load_and_clean_data(INPUT_CSV)
    if df.empty:
        print("Data kosong setelah load & clean. Hentikan.")
        return

    df_enriched = enrich_features(df)
    df_clustered = perform_clustering(df_enriched)
    results = aggregate_data(df_clustered)
    export_to_json(results, df_clustered)

    print("\nSelesai — file JSON tersedia di folder 'output/'")

if __name__ == "__main__":
    main()
