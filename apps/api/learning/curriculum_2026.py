"""Frozen NCT mapping used by migration 0005 and by the independent coverage check.

Changing the official map requires another version. Live lessons belong to PostgreSQL.
"""
SOURCE_URL = ("https://testcenter.kz/wp-content/uploads/2025/10/"
              "29_%D0%98%D0%BD%D1%84%D0%BE%D1%80%D0%BC%D0%B0%D1%82%D0%B8%D0%BA%D0%B0_%D1%80%D1%83%D1%81.pdf")
SOURCE_HASH = "3d5dcad2eb70e28fb147ce5b01d372613aecaea8557864de19c8e74ece61fc66"
SECTIONS = {
    "01": "Компьютерные системы",
    "02": "Информационные процессы",
    "03": "Компьютерное мышление",
    "04": "Аппаратное и программное обеспечение",
    "05": "Информационные процессы и системы",
    "06": "Создание и преобразование информационных объектов",
}

# Official codes and section numbers, language-independent keys, short editorial labels.
UNITS = {
    "01": ("01", "computer-devices", "Устройства компьютера"),
    "02": ("01", "networks-security", "Организация сетей и защита информации"),
    "03": ("02", "information-encoding", "Как представлять, измерять и кодировать информацию"),
    "04": ("02", "number-systems", "Системы счисления"),
    "05": ("02", "logic", "Логические основы компьютера"),
    "06": ("03", "python", "Реализация алгоритмов на Python"),
    "07": ("03", "algorithms", "Функции, рекурсия, строки, файлы, сортировка и графы"),
    "08": ("04", "hardware-software", "Оборудование и программы"),
    "09": ("05", "relational-data", "Реляционные базы данных"),
    "10": ("05", "database-queries", "Проектирование баз данных и запросы SQL"),
    "11": ("05", "technology-trends", "Технологические тренды, IT-стартапы и 3D-моделирование"),
    "12": ("06", "digital-objects", "Создание и обработка цифровых объектов"),
    "13": ("06", "web-design", "Веб-проектирование"),
}

# Internal ENTcord skills, not official assessment codes.
PILOT_SKILLS = {
    "04": {
        "place-value": "Определить вес разряда",
        "base-conversion": "Перевести число в другую систему счисления",
        "binary-arithmetic": "Выполнить арифметические действия в двоичной системе",
    },
    "05": {
        "boolean-expression": "Вычислить логическое выражение",
        "truth-table": "Построить таблицу истинности",
        "logic-circuit": "Записать выражение по логической схеме",
    },
}
