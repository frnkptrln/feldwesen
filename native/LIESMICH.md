# Feldwesen 1.2 für Apple Silicon

Öffne **Feldwesen.app** und wähle die Startpopulation. Voreingestellt sind 4.000 Wesen mit rund 40 MB Netzgewichten. Möglich sind auch 24.000, 100.000 und 400.000 Wesen. Bei 400.000 belegen die Netze rund 4,02 GB. Teilchenzustände, Felder und Grafikpuffer brauchen zusätzlichen Speicher.

Die neue Startansicht **Fluoreszenz** legt die jüngsten Wege der Zellen über ein Bild ihrer chemischen Umgebung. An den Kanten einer Konzentrationsänderung wirkt das Feld wie von der Seite beleuchtet. Bei stärkerem Zoom lösen sich einzelne Zellkörper auf. Die Farbstoffe, Hüllen und Einschlüsse sind eine grafische Darstellung. Die Positionen, Bewegungsrichtung und Energiewerte stammen aus der Simulation.

Für die Leuchtspuren werden acht Positionen im Abstand von drei Schritten je Wesen gespeichert. Bei sehr großer Population wird eine feste Auswahl dieser Spuren gezeichnet. Alle lebenden Zellen sind weiterhin sichtbar. Der Speicher für die Positionsgeschichte ist auf 32 Byte je Platz begrenzt.

## Das Mikroskop bedienen

| Aktion | Bedienung |
| --- | --- |
| Stelle vergrößern | Mit dem Mausrad scrollen oder auf dem Trackpad zwei Finger auseinanderziehen. Die Stelle unter dem Zeiger bleibt im Blick. |
| Stufenweise zoomen | Die Schaltflächen − und + zoomen um die Bildmitte, von 1× bis 16×. Nach einem Klick in die Kultur funktionieren auch die Tasten − und +. |
| Ausschnitt verschieben | Mit gedrückter Maustaste ziehen. An den Rändern setzt sich die Welt fort. |
| Ganze Kultur zeigen | **Übersicht** anklicken oder im Mikroskop die **0** drücken. |
| Nahrung oder Signalspuren ansehen | **Nahrung** bzw. **Signalspuren** wählen. Alle vier Ansichten zeigen denselben Ausschnitt. Helle Goldtöne stehen für viel Nahrung. In der Signalansicht kennzeichnen sechs Farbtöne die positiven und negativen Werte der drei Kanäle. |
| Füttern oder schneiden | Klicken füllt Nahrung auf. Umschalt-Klick entfernt Wesen und Spuren in einem kleinen Kreis. Für einen Pinselstrich die Wahltaste (⌥) beim Ziehen halten, zum Schneiden zusätzlich die Umschalttaste. Der Eingriff wird beim nächsten Schritt ausgeführt. |
| Nur die Kultur projizieren | **Bild füllen** blendet die Bedienelemente aus. Mit der Leertaste pausieren, mit **Esc** zurückkehren. |
| Einen Moment untersuchen | **Pause** friert die Kultur ein. Du kannst weiter zoomen oder die Ansicht wechseln. **Einzelschritt** führt einen Simulationsschritt aus. |

Die Simulation pausiert automatisch, wenn eine andere App aktiv wird oder das Fenster verborgen ist. Beim Zurückkehren setzt sie einen laufenden Versuch fort. Eine von Hand gesetzte Pause bleibt bestehen. Mit dem Schließen des Fensters endet die App.

## Was in einer Kultur steckt

Jedes Teilchen hat 10.040 eigene vorzeichenbehaftete 8-Bit-Parameter. Ein vollständig verbundenes Netz mit 16 Eingaben, zwei versteckten Schichten (96 und 80 Einheiten) und acht Ausgaben verwendet sämtliche Gewichte und Biaswerte einer Entscheidung. Die Gewichte liegen in getrennten GPU-Speicherbereichen pro Teilchen. Bei 400.000 Startteilchen sind das zusammen 4.016.000.000 Parameter.

Die Eingaben sind drei Signalwerte und die Nahrungsdichte, ihre jeweils zwei räumlichen Gradienten sowie Geschwindigkeit, Energievorrat und relatives Alter. Das Netz moduliert Bewegung, Teilungsschwelle, Energieaufteilung und Ausscheidungen. Die feste Grunddynamik umfasst Vorwärtsbewegung, Chemotaxis, Verbrauch und Regeneration der Nahrung sowie Ausbreitung und Zerfall der Signalspuren. Räumlich gruppierte und einzeln verteilte Gründer bilden den Anfang jeder Kultur. Farben markieren acht Gründergruppen.

Die Simulation aktualisiert pro Schritt für ungefähr ein Zweiunddreißigstel der Slots die komplette neuronale Entscheidung. Dazwischen behalten die Teilchen ihre Steuersignale. Alle lebenden Teilchen bewegen sich, verbrauchen Nahrung und beeinflussen das Feld in jedem Schritt. Es gibt kein Training. Bei einer Teilung bekommt ein Kind eine Kopie des elterlichen Netzes. Jedes Gewicht wird mit einer Wahrscheinlichkeit von 1/256 zur kleinen Mutation ausgewählt. Die Netzarchitektur ist fest.

Die gewählte Startpopulation ist zugleich die Obergrenze. Nachwuchs braucht einen freien Slot im Speicherblock des Elternteils. Alter und Energiemangel führen zum Tod. Pro Speicherblock sind höchstens 64 Geburten je Schritt möglich. Ein fester Seed reproduziert die Anfangsbedingungen. Die Reihenfolge konkurrierender Teilungen kann sich durch die parallele GPU-Ausführung unterscheiden.

## Start aus dem Quellcode

Die mitgelieferte App ist für Apple Silicon und macOS 13 oder neuer lokal gebaut und ad hoc signiert. Sie ist nicht von Apple notarisiert. Alternativ baut **Feldwesen-starten.command** die beiden Swift-Dateien mit den installierten Apple Command Line Tools und startet sie. Beide Fassungen laden den Metal-Shader beim Start. Ein separater Metal-Compiler ist für den normalen Lauf nicht erforderlich.

Für einen kleinen Test oder eine vorgegebene Größe kannst du im entpackten Ordner das Terminal verwenden.

```sh
./Feldwesen-starten.command --particles 24000 --seed 73
./Feldwesen-starten.command --particles 400000 --seed 73
./Feldwesen.app/Contents/MacOS/Feldwesen --self-test
```

Der GPU-Selbsttest gleicht zwei Startgenome ab, erzwingt eine Teilung und prüft die veränderten Gewichte beim Kind, das unberührte Elterngenom und die Populationsbilanz über 41 Schritte. Die Option `--layout-test` prüft ohne GPU die Parameterzahl und Speicherstrukturen sowie die Kamerakoordinaten für Zoom, Zeigeranker und Verschieben über den Weltrand. Der Test wurde mit dem ausgelieferten Programm ausgeführt. Die Entwicklungsumgebung stellte kein Metal-Gerät für den GPU-Selbsttest oder eine Messung der Bildrate bereit.
