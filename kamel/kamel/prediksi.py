import os, json, warnings
import numpy as np
import pandas as pd
from prophet import Prophet
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import LabelEncoder
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import classification_report, accuracy_score, confusion_matrix
import matplotlib.pyplot as plt
import seaborn as sns

warnings.filterwarnings("ignore", category=FutureWarning)

# -----------------------------
# Konfigurasi file & parameter
# -----------------------------
INPUT_CSV = "Project data TA.csv"         # Dataset input
OUTPUT_DIR = "output"                     # Folder output
PREDICT_DIR = os.path.join(OUTPUT_DIR, "predictions")  # Folder khusus hasil prediksi
AUG_MONTH = 8                             # Bulan prediksi (Agustus = 8)
AUG_DAYS = 31                             # Jumlah hari di bulan Agustus

# -----------------------------
# Fungsi utilitas
# -----------------------------
def ensure_dir(path):
    """Membuat folder jika belum ada"""
    if not os.path.exists(path):
        os.makedirs(path)

def write_json(path, obj):
    """Simpan objek Python ke file JSON dengan konversi datetime ke string"""
    def default(o):
        if isinstance(o, (pd.Timestamp, np.datetime64)):
            return str(o)
        return str(o) if hasattr(o, "isoformat") else o
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=2, ensure_ascii=False, default=default)

def safe_round_nonneg(x):
    """Bulatkan angka ke integer positif (jika NaN/negatif → 0)"""
    if x is None or (isinstance(x, float) and (np.isnan(x) or np.isinf(x))):
        return 0
    try:
        return int(max(0, round(float(x))))
    except:
        return 0

def week_of_month(day):
    """Hitung minggu ke berapa dari suatu tanggal"""
    return (day - 1) // 7 + 1

# -----------------------------
# Main pipeline
# -----------------------------
def main():
    # STEP 1: Load & Preprocess data
    print("[1/6] Load & preprocess data...")
    df = pd.read_csv(INPUT_CSV)

    # Parsing kolom Timestamp
    df["Timestamp"] = pd.to_datetime(
        df["Timestamp"],
        format="%b %d, %Y @ %H:%M:%S.%f",
        errors="coerce"
    )
    df.dropna(subset=["Timestamp"], inplace=True)

    # Cek kolom wajib
    required_cols = ["Attack Name", "Source IP", "Destination IP", "Country"]
    missing = [c for c in required_cols if c not in df.columns]
    if missing:
        raise RuntimeError(f"Kolom wajib hilang: {missing}")

    # Tambahkan kolom Count jika tidak ada
    if "Count" not in df.columns:
        df["Count"] = 1

    # Feature engineering waktu
    df["hour"] = df["Timestamp"].dt.hour
    df["day_of_week"] = df["Timestamp"].dt.day_name()
    df["week_of_month"] = df["Timestamp"].dt.day.apply(week_of_month)
    df.sort_values("Timestamp", inplace=True)

    # STEP 2: Latih model classifier (Random Forest)
    print("[2/6] Latih model classifier...")
    # Ambil 20 jenis serangan terbanyak
    top20_list = df["Attack Name"].value_counts().nlargest(20).index.tolist()
    df_top = df[df["Attack Name"].isin(top20_list)].copy()

    if df_top.empty:
        raise RuntimeError("❌ Tidak ada data Attack Name valid setelah filter Top-20!")

    # Encode fitur kategorikal
    label_encoders = {}
    for col in ["Country", "Source IP", "Destination IP", "day_of_week"]:
        le = LabelEncoder()
        df_top[col] = le.fit_transform(df_top[col].astype(str))
        label_encoders[col] = le

    # Fitur dan target
    feat_cols = ["hour", "week_of_month", "Country", "Source IP", "Destination IP", "day_of_week"]
    X = df_top[feat_cols]
    y = df_top["Attack Name"]

    # Split train/test (jika data cukup)
    if len(df_top) >= 10:
        X_train, X_test, y_train, y_test = train_test_split(
            X, y, test_size=0.2, random_state=42, stratify=y
        )
    else:
        X_train, y_train = X, y
        X_test, y_test = X, y

    # Latih model Random Forest
    clf = RandomForestClassifier(n_estimators=250, random_state=42, n_jobs=-1)
    clf.fit(X_train, y_train)

    # STEP 3: Evaluasi Model
    print("[3/6] Evaluasi model...")
    ensure_dir(PREDICT_DIR)
    if len(df_top) >= 10:
        y_pred = clf.predict(X_test)
        acc = accuracy_score(y_test, y_pred)
        report = classification_report(y_test, y_pred, output_dict=True)
        
        # Simpan hasil evaluasi ke JSON
        write_json(os.path.join(PREDICT_DIR, "ml_metrics.json"), {"accuracy": acc, "report": report})
        print(f"  -> Akurasi: {acc:.4f}")

        # Confusion Matrix + Heatmap
        cm = confusion_matrix(y_test, y_pred, labels=clf.classes_)
        plt.figure(figsize=(12, 8))
        sns.heatmap(cm, annot=True, fmt="d", cmap="Blues",
                    xticklabels=clf.classes_,
                    yticklabels=clf.classes_)
        plt.xlabel("Predicted")
        plt.ylabel("Actual")
        plt.title("Confusion Matrix")
        plt.tight_layout()
        plt.savefig(os.path.join(PREDICT_DIR, "confusion_matrix.png"))
        plt.close()
        print(f"  -> Confusion Matrix disimpan ke {os.path.join(PREDICT_DIR, 'confusion_matrix.png')}")

    else:
        print("Data terlalu sedikit untuk evaluasi akurasi.")

    # STEP 4: Forecasting Agustus (Hourly & Daily)
    print("[4/6] Forecasting Agustus...")

    # Prediksi jumlah serangan per JAM
    hourly = (
        df_top.groupby(pd.Grouper(key="Timestamp", freq="h"))["Count"]
        .sum().reset_index().rename(columns={"Timestamp": "ds", "Count": "y"})
    )
    if hourly["y"].sum() == 0:
        hourly.loc[hourly.index[-1], "y"] = 1

    m_hour = Prophet()
    m_hour.fit(hourly)
    future_hour = m_hour.make_future_dataframe(periods=AUG_DAYS * 24, freq="h")
    fhour = m_hour.predict(future_hour)
    last_train_date = hourly["ds"].max()
    fhour_aug = fhour[(fhour["ds"].dt.month == AUG_MONTH) & (fhour["ds"] > last_train_date)].copy()
    fhour_aug["yhat_clean"] = fhour_aug["yhat"].apply(safe_round_nonneg)

    # Prediksi jumlah serangan per HARI
    daily = (
        df_top.groupby(pd.Grouper(key="Timestamp", freq="D"))["Count"]
        .sum().reset_index().rename(columns={"Timestamp": "ds", "Count": "y"})
    )
    if daily["y"].sum() == 0:
        daily.loc[daily.index[-1], "y"] = 1

    m_day = Prophet()
    m_day.fit(daily)
    future_day = m_day.make_future_dataframe(periods=AUG_DAYS, freq="D")
    fday = m_day.predict(future_day)
    fday_aug = fday[(fday["ds"].dt.month == AUG_MONTH) & (fday["ds"] > last_train_date)].copy()
    fday_aug["yhat_clean"] = fday_aug["yhat"].apply(safe_round_nonneg)

    # STEP 5: Simpan hasil prediksi ke JSON
    print("[5/6] Simpan hasil JSON prediksi...")

    # Prediksi per jam (grup mingguan)
    weekly_by_hour = [
        {"month": int(r["ds"].month), "week_of_month": week_of_month(r["ds"].day),
         "hour": int(r["ds"].hour), "Count": int(r["yhat_clean"])}
        for _, r in fhour_aug.iterrows()
    ]

    # Prediksi per hari (grup mingguan)
    weekly_by_day = [
        {"month": int(r["ds"].month), "week_of_month": week_of_month(r["ds"].day),
         "day_of_week": r["ds"].day_name(), "Count": int(r["yhat_clean"])}
        for _, r in fday_aug.iterrows()
    ]

    # STEP 5a: Distribusi jenis serangan prediksi per minggu
    print("[5a] Hitung distribusi attack per minggu historis...")
    df["week_of_month"] = df["Timestamp"].dt.day.apply(week_of_month)

    # Hitung proporsi attack per (month, week)
    attack_props_weekly = (
        df[df["Attack Name"].isin(top20_list)]
        .groupby([df["Timestamp"].dt.month, "week_of_month"])["Attack Name"]
        .value_counts(normalize=True)
    )

    # Jika tidak ada, fallback ke proporsi global
    attack_props_global = df[df["Attack Name"].isin(top20_list)]["Attack Name"].value_counts(normalize=True)

    top_attacks_weekly = []
    for _, r in fday_aug.iterrows():
        ts, total = r["ds"], r["yhat_clean"]
        month, week = int(ts.month), week_of_month(ts.day)

        # Cek distribusi historis mingguan
        if (month, week) in attack_props_weekly.index.droplevel(-1):
            props = attack_props_weekly.loc[(month, week)]
        else:
            props = attack_props_global

        # Bagi jumlah serangan ke tiap attack sesuai proporsi
        for attack, prop in props.items():
            top_attacks_weekly.append({
                "month": month,
                "week_of_month": week,
                "Attack Name": attack,
                "Count": int(round(total * float(prop)))
            })

    # STEP 6: Simpan semua hasil JSON
    write_json(os.path.join(PREDICT_DIR, "weekly_attacks_by_hour.json"), weekly_by_hour)
    write_json(os.path.join(PREDICT_DIR, "weekly_attacks_by_day.json"), weekly_by_day)
    write_json(os.path.join(PREDICT_DIR, "top_attacks_weekly.json"), top_attacks_weekly)

    # File ringkasan semua prediksi
    write_json(os.path.join(PREDICT_DIR, "predicted_attacks_august.json"), {
        "weekly_by_hour": weekly_by_hour,
        "weekly_by_day": weekly_by_day,
        "top_attacks_weekly": top_attacks_weekly
    })

    print("\n[6/6] Selesai ✅ Semua hasil prediksi ada di folder 'output/predictions/'")

# Run main
if __name__ == "__main__":
    main()
